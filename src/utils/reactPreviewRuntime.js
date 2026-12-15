/* eslint-disable */
// Source of the React Studio preview runtime. It is inlined into the preview
// iframe as a <script>: a sandboxed srcdoc iframe has no origin, so the browser
// will not let it load a script from localhost. Kept as String.raw so the
// backslashes below reach the iframe unchanged. Do not use backticks, the
// dollar-brace sequence, or a closing script tag anywhere in this source.
const REACT_PREVIEW_RUNTIME = String.raw`
/* Kodikos React Studio preview runtime.
 *
 * Runs a multi-file React project inside the preview iframe without
 * node_modules: each local file is compiled with Babel into a CommonJS module,
 * and npm packages are loaded from esm.sh at the versions in package.json.
 *
 * Expects a JSON script element with id "__kodikos_project" holding
 * { files, entry }, and Babel standalone loaded before this runs.
 */
(function () {
  'use strict';

  var post = function (type, payload) {
    try {
      window.parent.postMessage({ source: 'react-studio-preview', type: type, payload: payload }, '*');
    } catch (error) {
      /* ignore */
    }
  };

  var format = function (value) {
    if (value instanceof Error) return value.stack || value.message;
    if (typeof value === 'string') return value;
    try {
      return JSON.stringify(value, null, 2);
    } catch (error) {
      return String(value);
    }
  };

  ['log', 'warn', 'error', 'info'].forEach(function (method) {
    var original = console[method];
    console[method] = function () {
      var args = Array.prototype.slice.call(arguments);
      post(method === 'log' ? 'console' : method, args.map(format).join(' '));
      original.apply(console, args);
    };
  });

  var showError = function (title, error) {
    var message = error && (error.message || String(error));
    post('runtime-error', title + ': ' + message);
    var overlay = document.getElementById('__kodikos_error') || document.createElement('div');
    overlay.id = '__kodikos_error';
    overlay.setAttribute('style', [
      'position:fixed', 'inset:0', 'z-index:2147483647', 'overflow:auto', 'padding:24px',
      'background:rgba(24,8,10,0.94)', 'color:#ffd7d7', 'font:13px/1.55 ui-monospace,Menlo,monospace',
      'white-space:pre-wrap',
    ].join(';'));
    overlay.textContent = title + '\n\n' + message;
    if (!overlay.parentNode) document.body.appendChild(overlay);
  };

  window.addEventListener('error', function (event) {
    post('runtime-error', event.message);
  });
  window.addEventListener('unhandledrejection', function (event) {
    post('runtime-error', (event.reason && event.reason.message) || String(event.reason));
  });

  var data;
  try {
    data = JSON.parse(document.getElementById('__kodikos_project').textContent);
  } catch (error) {
    showError('Could not read the project', error);
    return;
  }

  var files = data.files || {};
  var entry = data.entry;

  if (!entry) {
    showError('No entry file', new Error('Add src/index.jsx or src/main.jsx (or an App.jsx) to run the project.'));
    return;
  }

  // ---------- package versions ----------

  var pkg = {};
  try {
    pkg = files['package.json'] ? JSON.parse(files['package.json']) : {};
  } catch (error) {
    console.warn('package.json could not be parsed; using latest package versions.');
  }
  var declared = Object.assign({}, pkg.devDependencies || {}, pkg.peerDependencies || {}, pkg.dependencies || {});

  var cleanVersion = function (range) {
    if (typeof range !== 'string') return '';
    var match = range.trim().match(/^[\^~>=<\s]*(\d+(?:\.\d+){0,2}(?:-[\w.]+)?)/);
    return match ? match[1] : '';
  };

  var reactVersion = cleanVersion(declared.react) || '18.3.1';
  var reactDomVersion = cleanVersion(declared['react-dom']) || reactVersion;

  var splitSpecifier = function (spec) {
    var parts = spec.split('/');
    var name = spec.charAt(0) === '@' ? parts.slice(0, 2).join('/') : parts[0];
    return { name: name, subpath: spec.slice(name.length) };
  };

  var packageUrl = function (spec) {
    var split = splitSpecifier(spec);
    var name = split.name;
    if (name === 'react') {
      return 'https://esm.sh/react@' + reactVersion + split.subpath;
    }
    if (name === 'react-dom') {
      return 'https://esm.sh/react-dom@' + reactDomVersion + split.subpath + '?deps=react@' + reactVersion;
    }
    var version = cleanVersion(declared[name]);
    // Sharing the React version keeps one React instance across all packages.
    return 'https://esm.sh/' + name + (version ? '@' + version : '') + split.subpath
      + '?deps=react@' + reactVersion + ',react-dom@' + reactDomVersion;
  };

  // ---------- paths ----------

  var normalizePath = function (path) {
    var out = [];
    path.split('/').forEach(function (segment) {
      if (!segment || segment === '.') return;
      if (segment === '..') out.pop();
      else out.push(segment);
    });
    return out.join('/');
  };

  var dirname = function (path) {
    var index = path.lastIndexOf('/');
    return index === -1 ? '' : path.slice(0, index);
  };

  var EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', '.json', '.css'];

  var has = function (path) {
    return Object.prototype.hasOwnProperty.call(files, path);
  };

  var tryResolve = function (base) {
    if (has(base)) return base;
    for (var i = 0; i < EXTENSIONS.length; i += 1) {
      if (has(base + EXTENSIONS[i])) return base + EXTENSIONS[i];
    }
    for (var j = 0; j < EXTENSIONS.length; j += 1) {
      if (has(base + '/index' + EXTENSIONS[j])) return base + '/index' + EXTENSIONS[j];
    }
    return null;
  };

  var isRelative = function (spec) {
    return spec.charAt(0) === '.' || spec.charAt(0) === '/';
  };

  var resolveLocal = function (spec, fromPath) {
    if (spec.charAt(0) === '.') return tryResolve(normalizePath(dirname(fromPath) + '/' + spec));
    if (spec.charAt(0) === '/') {
      return tryResolve(normalizePath(spec)) || tryResolve(normalizePath('public/' + spec));
    }
    if (spec.indexOf('@/') === 0 || spec.indexOf('~/') === 0) {
      return tryResolve(normalizePath('src/' + spec.slice(2)));
    }
    // CRA/TS "baseUrl: src" style absolute imports, only when not an npm package.
    if (!declared[splitSpecifier(spec).name]) {
      return tryResolve(normalizePath('src/' + spec));
    }
    return null;
  };

  // ---------- compile ----------

  var SCRIPT_RE = /\.(jsx?|tsx?|mjs|cjs)$/;
  var STYLE_RE = /\.(css|scss|sass|less)$/;
  var compiled = {};
  var externals = {};
  var externalSpecs = {};

  var compile = function (path) {
    var source = String(files[path])
      .replace(/import\.meta\.env/g, '__kodikos_env')
      .replace(/import\.meta\.hot/g, 'undefined');
    var isTs = /\.tsx?$/.test(path);
    var presets = [['react', { runtime: 'automatic' }]];
    if (isTs) presets.unshift(['typescript', { isTSX: /\.tsx$/.test(path), allExtensions: true }]);

    return window.Babel.transform(source, {
      filename: path,
      sourceType: 'module',
      presets: presets,
      plugins: ['transform-modules-commonjs'],
    }).code;
  };

  var REQUIRE_RE = /\brequire\((["'])([^"']+)\1\)/g;

  var collect = function (path) {
    if (compiled[path] !== undefined || !SCRIPT_RE.test(path)) return;
    try {
      compiled[path] = compile(path);
    } catch (error) {
      throw new Error('Failed to compile ' + path + '\n' + error.message);
    }

    var match;
    var code = compiled[path];
    var specs = [];
    REQUIRE_RE.lastIndex = 0;
    while ((match = REQUIRE_RE.exec(code))) specs.push(match[2]);

    specs.forEach(function (spec) {
      var local = resolveLocal(spec, path);
      if (local) {
        collect(local);
      } else if (!isRelative(spec)) {
        externalSpecs[spec] = true;
      }
    });
  };

  // ---------- module loading ----------

  var processShim = { env: { NODE_ENV: 'development', PUBLIC_URL: '' } };
  window.process = window.process || processShim;
  window.global = window.global || window;
  var importMetaEnv = { MODE: 'development', DEV: true, PROD: false, BASE_URL: '/' };

  var toCommonJs = function (namespace) {
    var out = { __esModule: true };
    Object.keys(namespace).forEach(function (key) {
      out[key] = namespace[key];
    });
    if (!('default' in namespace)) out.default = out;
    return out;
  };

  var cache = {};

  var assetUrl = function (path) {
    var content = files[path];
    if (typeof content === 'string' && content.indexOf('data:') === 0) return content;
    if (/\.svg$/.test(path)) return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(content);
    return '';
  };

  var injectStyle = function (path) {
    var style = document.createElement('style');
    style.setAttribute('data-file', path);
    style.textContent = String(files[path]);
    document.head.appendChild(style);
    if (!/\.css$/.test(path)) {
      console.warn(path + ' is included as plain CSS; Sass/Less are not compiled in the preview.');
    }
  };

  var load = function (path) {
    if (cache[path]) return cache[path].exports;
    var module = { exports: {} };
    cache[path] = module;

    if (STYLE_RE.test(path)) {
      injectStyle(path);
      if (/\.module\.\w+$/.test(path)) {
        // CSS modules: class names map to themselves.
        module.exports = new Proxy({}, {
          get: function (target, key) {
            if (key === '__esModule') return false;
            return typeof key === 'string' ? key : undefined;
          },
        });
      }
      return module.exports;
    }

    if (/\.json$/.test(path)) {
      module.exports = JSON.parse(files[path]);
      return module.exports;
    }

    if (!SCRIPT_RE.test(path)) {
      var url = assetUrl(path);
      var React = externals.react;
      module.exports = {
        __esModule: true,
        default: url,
        ReactComponent: function (props) {
          return React ? React.createElement('img', Object.assign({ src: url, alt: '' }, props)) : null;
        },
      };
      return module.exports;
    }

    var localRequire = function (spec) {
      var local = resolveLocal(spec, path);
      if (local) return load(local);
      if (externals[spec]) return externals[spec];
      throw new Error('Cannot find module "' + spec + '" imported from ' + path);
    };

    var fn = new Function(
      'require', 'module', 'exports', 'process', '__kodikos_env',
      compiled[path] + '\n//# sourceURL=kodikos:///' + path
    );
    fn(localRequire, module, module.exports, processShim, importMetaEnv);
    return module.exports;
  };

  var run = function () {
    try {
      collect(entry);
    } catch (error) {
      showError('Compile error', error);
      return;
    }

    externalSpecs.react = true;
    var specs = Object.keys(externalSpecs);

    Promise.all(specs.map(function (spec) {
      return import(packageUrl(spec)).then(function (namespace) {
        externals[spec] = toCommonJs(namespace);
      }, function (error) {
        throw new Error('Could not load package "' + spec + '" (' + error.message + ')');
      });
    })).then(function () {
      var rootElement = document.getElementById('root') || document.getElementById('app');
      var exported = load(entry);

      // If the entry is just a component (e.g. App.jsx), render it for the user.
      if (rootElement && !rootElement.hasChildNodes() && exported && typeof exported.default === 'function') {
        return import(packageUrl('react-dom/client')).then(function (client) {
          if (!rootElement.hasChildNodes()) {
            client.createRoot(rootElement).render(externals.react.createElement(exported.default));
          }
        });
      }
      return null;
    }).then(function () {
      post('status', 'Preview refreshed successfully.');
    }).catch(function (error) {
      showError('Runtime error', error);
    });
  };

  if (!window.Babel) {
    showError('Preview unavailable', new Error('Babel failed to load. Check your internet connection.'));
    return;
  }

  run();
}());
`;

export default REACT_PREVIEW_RUNTIME;

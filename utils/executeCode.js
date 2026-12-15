// Runs a program through the online compiler (onlinecompiler.io): Python,
// C, C++ and JavaScript (run by Deno, which runs plain JS as-is). The public
// Piston API used for JavaScript before went allow-list only in Feb 2026. Used by POST /api/execute and the MCP run_code tool.
// Resolves to { status, body }: an HTTP status and the JSON body to send.

const { bundleProject } = require('./bundleProject');

const reply = (status, body) => ({ status, body });

const executeCode = async (options = {}) => {
  const compiledLanguageMap = {
    python: 'python-3.14',
    c: 'gcc-15',
    cpp: 'g++-15',
    javascript: 'typescript-deno',
  };
  const requestedLanguage = typeof options.language === 'string' ? options.language : 'javascript';
  const language = Object.prototype.hasOwnProperty.call(compiledLanguageMap, requestedLanguage)
    ? requestedLanguage
    : 'javascript';
  const input = typeof options.input === 'string' ? options.input : '';

  // A multi-file project ({ files: { path: content }, entry }) is packed into
  // one program first. Plain { code } still works for single files.
  let source = typeof options.code === 'string' ? options.code : '';
  let entry = null;
  const hasFiles = options.files && typeof options.files === 'object' && !Array.isArray(options.files);
  if (hasFiles && language !== 'javascript') {
    const bundled = bundleProject({ language, files: options.files, entry: options.entry });
    if (bundled.error) return reply(400, { message: bundled.error });
    source = bundled.code;
    entry = bundled.entry;
  }

  if (!source.trim()) {
    return reply(400, {
      message: language !== 'javascript'
        ? `${language === 'cpp' ? 'C++' : language.toUpperCase()} code is required to run the program.`
        : 'JavaScript code is required to run the program.',
    });
  }

  try {
    const onlineCompilerApiKey = process.env.ONLINE_COMPILER_API_KEY;
    const onlineCompilerUrl = process.env.ONLINE_COMPILER_URL || 'https://api.onlinecompiler.io/api/run-code-sync/';

    if (!onlineCompilerApiKey) {
      return reply(500, {
        message: 'ONLINE_COMPILER_API_KEY is missing on the server.',
      });
    }

    const executionResponse = await fetch(onlineCompilerUrl, {
      method: 'POST',
      headers: {
        Authorization: onlineCompilerApiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        compiler: options.compiler || compiledLanguageMap[language],
        code: source,
        input,
      }),
    });

    const rawBody = await executionResponse.text();
    let payload = {};

    try {
      payload = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      payload = { message: rawBody || 'Execution service returned an unreadable response.' };
    }

    if (!executionResponse.ok) {
      return reply(executionResponse.status, {
        message: payload?.message || payload?.error || 'Execution service failed to run the code.',
        details: payload,
      });
    }

    return reply(200, {
      entry,
      output: payload?.output || '',
      error: payload?.error || '',
      status: payload?.status || 'unknown',
      exitCode: payload?.exit_code,
      signal: payload?.signal ?? null,
      time: payload?.time || '',
      total: payload?.total || '',
      memory: payload?.memory || '',
      details: payload,
    });
  } catch (error) {
    return reply(502, {
      message: 'Unable to reach the execution service.',
      details: error.message,
    });
  }
};

module.exports = { executeCode };

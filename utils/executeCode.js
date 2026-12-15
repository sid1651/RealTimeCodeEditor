// Runs a program through the online compiler (Python, C, C++) or Piston
// (JavaScript). Used by POST /api/execute and the MCP run_code tool.
// Resolves to { status, body }: an HTTP status and the JSON body to send.

const reply = (status, body) => ({ status, body });

const executeCode = async (options = {}) => {
  const compiledLanguageMap = {
    python: 'python-3.14',
    c: 'gcc-15',
    cpp: 'g++-15',
  };
  const requestedLanguage = typeof options.language === 'string' ? options.language : 'javascript';
  const language = Object.prototype.hasOwnProperty.call(compiledLanguageMap, requestedLanguage)
    ? requestedLanguage
    : 'javascript';
  const source = typeof options.code === 'string' ? options.code : '';
  const input = typeof options.input === 'string' ? options.input : '';

  if (!source.trim()) {
    return reply(400, {
      message: language !== 'javascript'
        ? `${language === 'cpp' ? 'C++' : language.toUpperCase()} code is required to run the program.`
        : 'JavaScript code is required to run the program.',
    });
  }

  try {
    if (language !== 'javascript') {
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
          message: payload?.message || 'Execution service failed to run the code.',
          details: payload,
        });
      }

      return reply(200, {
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
    }

    const executionResponse = await fetch('https://emacs.piston.rs/api/v2/execute', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        language: 'javascript',
        version: '18.15.0',
        files: [{ content: source }],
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
        message: payload?.message || 'Execution service failed to run the code.',
        details: payload,
      });
    }

    const output =
      payload?.run?.output ||
      payload?.message ||
      payload?.compile?.stderr ||
      payload?.run?.stderr ||
      'Execution finished with no output.';

    return reply(200, {
      output,
      error: payload?.compile?.stderr || payload?.run?.stderr || '',
      status: 'success',
      exitCode: payload?.run?.code ?? 0,
      signal: payload?.run?.signal ?? null,
      time: '',
      total: '',
      memory: '',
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

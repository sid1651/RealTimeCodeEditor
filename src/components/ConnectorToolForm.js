import React, { useMemo, useState } from 'react';
import { Loader2, Play } from '../icons';

// Builds a form from a tool's parameters. Text, numbers, yes/no and lists of
// choices get their own inputs; anything nested is typed as JSON.
const isJsonType = (type) => type === 'object' || type === 'array';

const initialValue = (param) => {
  if (param.default !== undefined && param.default !== null) {
    return isJsonType(param.type) ? JSON.stringify(param.default, null, 2) : param.default;
  }
  return param.type === 'boolean' ? '' : '';
};

const toArgs = (params, values) => {
  const args = {};
  for (const param of params) {
    const raw = values[param.name];
    if (raw === '' || raw === undefined || raw === null) continue;
    if (param.type === 'integer' || param.type === 'number') {
      const number = Number(raw);
      if (Number.isNaN(number)) throw new Error(`${param.name} must be a number.`);
      args[param.name] = number;
    } else if (param.type === 'boolean') {
      args[param.name] = raw === 'true';
    } else if (isJsonType(param.type)) {
      try {
        args[param.name] = JSON.parse(raw);
      } catch {
        throw new Error(`${param.name} must be valid JSON.`);
      }
    } else {
      args[param.name] = raw;
    }
  }
  return args;
};

export const KindBadge = ({ kind }) => (
  <span className={`connectorKind connectorKind--${kind}`}>
    {kind === 'read' ? 'Reads' : kind === 'destructive' ? 'Deletes' : 'Changes'}
  </span>
);

const ConnectorToolForm = ({ tool, onRun, running }) => {
  const params = useMemo(() => tool.params || [], [tool.params]);
  const [values, setValues] = useState(() => Object.fromEntries(params.map((param) => [param.name, initialValue(param)])));
  const [showOptional, setShowOptional] = useState(false);
  const [error, setError] = useState('');

  const required = params.filter((param) => param.required);
  const optional = params.filter((param) => !param.required);
  const visible = showOptional ? params : required;

  const submit = (event) => {
    event.preventDefault();
    setError('');
    let args;
    try {
      args = toArgs(params, values);
    } catch (problem) {
      setError(problem.message);
      return;
    }
    const missing = required.filter((param) => args[param.name] === undefined).map((param) => param.name);
    if (missing.length) {
      setError(`Fill in ${missing.join(', ')}.`);
      return;
    }
    onRun(args);
  };

  const field = (param) => {
    const id = `tool-${tool.slug}-${param.name}`;
    const value = values[param.name] ?? '';
    const set = (next) => setValues((current) => ({ ...current, [param.name]: next }));
    let input;
    if (param.enum?.length) {
      input = (
        <select id={id} value={value} onChange={(event) => set(event.target.value)}>
          <option value="">—</option>
          {param.enum.map((choice) => <option key={String(choice)} value={choice}>{String(choice)}</option>)}
        </select>
      );
    } else if (param.type === 'boolean') {
      input = (
        <select id={id} value={value} onChange={(event) => set(event.target.value)}>
          <option value="">—</option>
          <option value="true">Yes</option>
          <option value="false">No</option>
        </select>
      );
    } else if (isJsonType(param.type)) {
      input = (
        <textarea
          id={id}
          rows={3}
          value={value}
          placeholder={param.type === 'array' ? '["one", "two"]' : '{ "key": "value" }'}
          onChange={(event) => set(event.target.value)}
        />
      );
    } else {
      const long = /body|description|content|text|message/i.test(param.name);
      const placeholder = param.example !== undefined ? `e.g. ${String(param.example).slice(0, 80)}` : '';
      input = long ? (
        <textarea id={id} rows={3} value={value} placeholder={placeholder} onChange={(event) => set(event.target.value)} />
      ) : (
        <input
          id={id}
          type={param.type === 'integer' || param.type === 'number' ? 'number' : 'text'}
          value={value}
          placeholder={placeholder}
          onChange={(event) => set(event.target.value)}
        />
      );
    }
    return (
      <label key={param.name} className="connectorToolField" htmlFor={id}>
        <span>
          <code>{param.name}</code>
          {param.required ? <em>required</em> : null}
        </span>
        {input}
        {param.description ? <small>{param.description}</small> : null}
      </label>
    );
  };

  return (
    <form className="connectorToolForm" onSubmit={submit}>
      {visible.length ? visible.map(field) : <p className="connectMuted">This tool needs no input.</p>}
      {optional.length ? (
        <button type="button" className="connectorToolMore" onClick={() => setShowOptional((open) => !open)}>
          {showOptional ? 'Hide optional fields' : `Show ${optional.length} optional field${optional.length === 1 ? '' : 's'}`}
        </button>
      ) : null}
      {error ? <p className="roomAppError">{error}</p> : null}
      <button type="submit" className="btn-primary" disabled={running}>
        {running ? <Loader2 size={14} className="spin" /> : <Play size={14} />} Run
      </button>
    </form>
  );
};

export default ConnectorToolForm;

import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { Play, Plus, Trash2 } from '../icons';
import { createInterview } from '../utils/interviewApi';
import './InterviewPanel.css';

const LANGUAGES = [
  ['python', 'Python'],
  ['cpp', 'C++'],
  ['c', 'C'],
  ['vanilla', 'Web (HTML/CSS/JS)'],
  ['react', 'React'],
];

// The dashboard's "New interview" dialog. Calls onCreated(room) with the new
// room ({ roomId, title, language }).
const InterviewCreateModal = ({ onClose, onCreated }) => {
  const [form, setForm] = useState({
    language: 'python',
    problemTitle: '',
    problemStatement: '',
    durationMinutes: 45,
  });
  const [tests, setTests] = useState([]);
  const [isSaving, setIsSaving] = useState(false);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    setIsSaving(true);
    try {
      const data = await createInterview({ ...form, durationMinutes: Number(form.durationMinutes), tests });
      toast.success('Interview room created.');
      onCreated(data.room);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not create the interview.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <div className="dashboardModalBackdrop" onClick={onClose} />
      <div className="dashboardModal interviewCreateModal" role="dialog" aria-label="New interview">
        <div className="dashboardModalHead">
          <div>
            <p className="dashboardEyebrow">Interview mode</p>
            <h3>New interview</h3>
          </div>
          <button type="button" className="dashboardIconBtn" onClick={onClose} aria-label="Close">×</button>
        </div>

        <form className="dashboardModalForm" onSubmit={submit}>
          <div className="interviewCreateRow">
            <label>
              Problem title
              <input value={form.problemTitle} onChange={set('problemTitle')} placeholder="Two sum" maxLength={160} autoFocus />
            </label>
            <label>
              Time limit (min)
              <input type="number" min={1} max={600} value={form.durationMinutes} onChange={set('durationMinutes')} />
            </label>
          </div>

          <label>
            Language
            <select value={form.language} onChange={set('language')}>
              {LANGUAGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>

          <label>
            Problem statement
            <textarea
              className="dashboardModalTextarea"
              value={form.problemStatement}
              onChange={set('problemStatement')}
              rows={7}
              placeholder="Describe the task, the input format and the expected output. The candidate sees this when you start the clock."
            />
          </label>

          <div className="interviewCreateTests">
            <strong>Hidden test cases <span className="interviewMuted">(optional; stdin → expected stdout)</span></strong>
            {tests.map((test, index) => (
              <div key={index} className="interviewCreateTest">
                <textarea
                  rows={2}
                  value={test.input}
                  placeholder="Input"
                  aria-label={`Test ${index + 1} input`}
                  onChange={(event) => setTests((current) => current.map((item, i) => (i === index ? { ...item, input: event.target.value } : item)))}
                />
                <textarea
                  rows={2}
                  value={test.expectedOutput}
                  placeholder="Expected output"
                  aria-label={`Test ${index + 1} expected output`}
                  onChange={(event) => setTests((current) => current.map((item, i) => (i === index ? { ...item, expectedOutput: event.target.value } : item)))}
                />
                <button type="button" className="dashboardIconBtn" title="Remove" onClick={() => setTests((current) => current.filter((_, i) => i !== index))}>
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className="btn-outline"
              onClick={() => setTests((current) => [...current, { name: `Test ${current.length + 1}`, input: '', expectedOutput: '' }])}
            >
              <Plus size={14} /> Add test case
            </button>
          </div>

          <button type="submit" className="btn-primary" disabled={isSaving}>
            <Play size={16} /> {isSaving ? 'Creating…' : 'Create interview room'}
          </button>
        </form>
      </div>
    </>
  );
};

export default InterviewCreateModal;

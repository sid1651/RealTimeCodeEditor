import { api } from './api';

const base = (roomId) => `/api/interviews/${encodeURIComponent(roomId)}`;

export const createInterview = async (payload) => (await api.post('/api/interviews', payload)).data;
export const getInterview = async (roomId) => (await api.get(base(roomId))).data;
export const updateInterview = async (roomId, payload) => (await api.put(base(roomId), payload)).data;
export const startInterview = async (roomId) => (await api.post(`${base(roomId)}/start`)).data;
export const endInterview = async (roomId) => (await api.post(`${base(roomId)}/end`)).data;
export const saveInterviewNotes = async (roomId, notes) => (await api.put(`${base(roomId)}/notes`, { notes })).data;
export const runInterviewTests = async (roomId) => (await api.post(`${base(roomId)}/run-tests`)).data;
export const getInterviewReplay = async (roomId) => (await api.get(`${base(roomId)}/replay`)).data;
export const reportFullscreenExit = async (roomId, reason = 'left') => (await api.post(`${base(roomId)}/fullscreen-exit`, { reason })).data;
export const saveInterviewScorecard = async (roomId, scorecard) => (await api.put(`${base(roomId)}/scorecard`, scorecard)).data;

export const SCORECARD_AREAS = ['Problem solving', 'Code quality', 'Communication', 'Testing & edge cases'];
export const RECOMMENDATIONS = [
  { value: 'strong_no', label: 'Strong no' },
  { value: 'no', label: 'No' },
  { value: 'yes', label: 'Yes' },
  { value: 'strong_yes', label: 'Strong yes' },
];

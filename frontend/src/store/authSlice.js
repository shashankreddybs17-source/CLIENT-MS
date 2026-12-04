import { createSlice } from '@reduxjs/toolkit';

const auth = createSlice({
  name: 'auth',
  initialState: { user: null, status: 'checking', error: '' },
  reducers: {
    sessionLoaded(state, { payload }) {
      state.user = payload;
      state.status = 'ready';
      state.error = '';
    },
    sessionEnded(state) {
      state.user = null;
      state.status = 'ready';
    },
    sessionFailed(state, { payload }) {
      state.error = payload;
      state.status = 'ready';
    },
  },
});

export const { sessionLoaded, sessionEnded, sessionFailed } = auth.actions;
export default auth.reducer;

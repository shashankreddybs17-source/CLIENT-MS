import { useEffect, useState } from 'react';
import api, { errorMessage } from '../api/client.js';

export function useResource(path, revision = 0) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!path) return undefined;
    const controller = new AbortController();
    api
      .get(path, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted)
          setResult({ path, revision, data, error: '' });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setResult({ path, revision, data: null, error: errorMessage(error) });
      });
    return () => controller.abort();
  }, [path, revision]);

  const data = result?.path === path ? result.data : null;
  const latest = result?.path === path && result.revision === revision;
  return {
    data,
    error: latest ? result.error : '',
    pending: Boolean(path) && !latest && !data,
  };
}

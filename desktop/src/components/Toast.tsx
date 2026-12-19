import React, { createContext, useCallback, useContext, useState } from 'react';
import { Alert, Snackbar } from '@mui/material';

type ToastFn = (msg: string, severity?: 'success' | 'info' | 'warning' | 'error') => void;
const ToastCtx = createContext<ToastFn>(() => {});

export function useToast(): ToastFn {
  return useContext(ToastCtx);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState('');
  const [sev, setSev] = useState<'success' | 'info' | 'warning' | 'error'>('info');

  const push = useCallback<ToastFn>((m, s = 'info') => {
    setMsg(m);
    setSev(s);
    setOpen(true);
  }, []);

  return (
    <ToastCtx.Provider value={push}>
      {children}
      <Snackbar open={open} autoHideDuration={3200} onClose={() => setOpen(false)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        <Alert severity={sev} variant="filled" onClose={() => setOpen(false)} sx={{ borderRadius: 2 }}>
          {msg}
        </Alert>
      </Snackbar>
    </ToastCtx.Provider>
  );
}
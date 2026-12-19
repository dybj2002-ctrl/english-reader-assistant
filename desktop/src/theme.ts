import { createTheme } from '@mui/material/styles';

// 设计语言对齐 WorkBuddy 设置页：白底、浅灰分区、绿色强调、深灰正文
export const theme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: '#07c05f', light: '#4fd68b', dark: '#059c4c', contrastText: '#ffffff' },
    secondary: { main: '#5d5d5d' },
    success: { main: '#1a7f37' },
    warning: { main: '#b45309' },
    error: { main: '#b3261e' },
    background: { default: '#ffffff', paper: '#ffffff' },
    text: { primary: '#1f1f1f', secondary: '#8f8f8f' },
    divider: '#ececec',
  },
  shape: { borderRadius: 12 },
  typography: {
    fontFamily: `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif`,
    h4: { fontWeight: 700, letterSpacing: '-0.3px' },
    h5: { fontWeight: 700 },
    h6: { fontWeight: 700 },
    button: { textTransform: 'none', fontWeight: 600 },
  },
  components: {
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: { borderRadius: 999, paddingInline: 18, paddingBlock: 7 },
        outlined: { borderColor: '#e5e5e5', color: '#1f1f1f', '&:hover': { borderColor: '#d4d4d4', background: '#f7f7f8' } },
      },
    },
    MuiPaper: { styleOverrides: { root: { backgroundImage: 'none', border: '1px solid #ececec' } } },
    MuiCard: { styleOverrides: { root: { borderRadius: 14, border: '1px solid #ececec', boxShadow: '0 1px 3px rgba(0,0,0,.04)' } } },
    MuiChip: { styleOverrides: { root: { fontWeight: 500, borderRadius: 999 } } },
    MuiTableCell: { styleOverrides: { root: { borderColor: '#f0f0f0' } } },
    MuiLinearProgress: { styleOverrides: { root: { borderRadius: 999, backgroundColor: '#ececec' }, bar: { borderRadius: 999 } } },
    MuiOutlinedInput: { styleOverrides: { root: { borderRadius: 10, '& fieldset': { borderColor: '#e5e5e5' } } } },
    MuiToggleButton: { styleOverrides: { root: { borderRadius: 10, textTransform: 'none', fontWeight: 500 } } },
  },
});

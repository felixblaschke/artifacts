/** Standalone storage and theme defaults; never read agent or global settings. */
export const ARTIFACT_DIR = '.artifacts';
export const HOST = '127.0.0.1';

export const CONFIG = {
    theme: 'auto',
    accent: '#d67858',
    accentLight: '#b95730',
    maxWidth: 860,
};
export const READER_CONFIG = { ...CONFIG, accent: '#ffa293', accentLight: '#b74445' };

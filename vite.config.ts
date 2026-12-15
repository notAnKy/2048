import { defineConfig } from 'vite';
import { localApi } from './server/dev.js';

export default defineConfig({ plugins: [localApi()] });

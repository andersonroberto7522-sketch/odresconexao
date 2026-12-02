// Função serverless da Vercel: recebe TODAS as chamadas /api/* (ver vercel.json).
// Os arquivos de public/ são servidos direto pela CDN da Vercel.
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';

let app;

export default async function handler(req, res) {
  try {
    app ??= createApp(loadConfig());
  } catch (error) {
    console.error('[config]', error.message);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ message: 'Servidor mal configurado. Veja os logs da Vercel.', code: 'config' }));
  }
  return app.handle(req, res);
}

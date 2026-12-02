import { createApp } from './app.js';
import { loadConfig, loadEnvFile } from './config.js';

loadEnvFile();
const config = loadConfig();
const app = createApp(config);

// Migra o banco e cria o primeiro Supervisor (se ADMIN_PASSWORD estiver definido e não houver usuários).
const address = await app.listen();
console.log(`Conexão Odres 9 rodando em http://${address.address}:${address.port}`);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    console.log(`\n${signal} recebido, encerrando...`);
    await app.close();
    process.exit(0);
  });
}

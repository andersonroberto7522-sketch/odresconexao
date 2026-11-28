import { createApp } from './app.js';
import { loadConfig, loadEnvFile } from './config.js';

loadEnvFile();
const config = loadConfig();
const app = createApp(config);

// Cria o primeiro Supervisor automaticamente (somente se o banco ainda não tem usuários).
if (!app.users.hasUsers()) {
  if (config.admin.password) {
    await app.users.createAdmin({
      username: config.admin.username,
      name: config.admin.name,
      password: config.admin.password,
    });
    console.log(`Supervisor "${config.admin.username}" criado. Remova ADMIN_PASSWORD do .env.`);
  } else {
    console.warn('Nenhum usuário cadastrado. Defina ADMIN_PASSWORD no .env ou rode: npm run create-admin');
  }
}

const address = await app.listen();
console.log(`Conexão Odres 9 rodando em http://${address.address}:${address.port}`);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    console.log(`\n${signal} recebido, encerrando...`);
    await app.close();
    process.exit(0);
  });
}

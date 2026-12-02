// Uso: npm run create-admin -- <login> "<Nome completo>" <senha>
import { createApp } from '../server/app.js';
import { loadConfig, loadEnvFile } from '../server/config.js';

loadEnvFile();
const [username, name, password] = process.argv.slice(2);
if (!username || !name || !password) {
  console.error('Uso: npm run create-admin -- <login> "<Nome completo>" <senha>');
  process.exit(1);
}

const config = loadConfig();
const app = createApp({ ...config, port: 0 });
try {
  await app.db.migrate();
  await app.db.seedStores(config.stores);
  await app.users.createAdmin({ username, name, password });
  console.log(`Supervisor "${username}" criado com sucesso.`);
} catch (error) {
  console.error('Não foi possível criar o usuário:', error.message);
  process.exitCode = 1;
} finally {
  await app.close();
}

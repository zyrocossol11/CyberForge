import { resetAllDatabases } from './db.ts';

const db = resetAllDatabases();
db.close();
console.log('CyberForge databases reset and re-seeded cleanly.');

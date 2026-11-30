import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Hard CI/CD safeguard: Routine deployments must NEVER execute bulk sync scripts
if (process.env.CI || process.env.GITHUB_ACTIONS) {
  console.log('[SAFETY] Bulk question sync script automatically skipped in CI/CD environment to protect production admin edits and diagrams.');
  process.exit(0);
}

const scripts = [
  'sync_biomolecules_jee.mjs',
  'sync_amines_jee.mjs',
  'sync_alcohols_jee_to_db.mjs',
  'sync_aldehydes_ketones_jee.mjs',
  'sync_halo_jee.mjs'
];

async function runScript(scriptName) {
  return new Promise((resolve) => {
    console.log(`\n========================================`);
    console.log(`RUNNING: ${scriptName}`);
    console.log(`========================================`);

    const scriptPath = path.join(__dirname, scriptName);
    const child = spawn(process.execPath, [scriptPath], {
      stdio: 'inherit',
      env: process.env
    });

    child.on('close', (code) => {
      console.log(`[${scriptName}] Exited with code ${code}`);
      resolve(code === 0);
    });

    child.on('error', (err) => {
      console.error(`[${scriptName}] Failed to start:`, err);
      resolve(false);
    });
  });
}

async function main() {
  console.log('=== SYNCING ALL JEE CHEMISTRY CHAPTERS TO PRODUCTION DATABASE ===');
  for (const s of scripts) {
    try {
      await runScript(s);
    } catch (err) {
      console.error(`Error running ${s}:`, err);
    }
  }
  console.log('\n=== ALL JEE CHEMISTRY CHAPTERS SYNC COMPLETED ===');
  process.exit(0);
}

main();

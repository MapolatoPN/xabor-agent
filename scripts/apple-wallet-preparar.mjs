// ─── Preparar las credenciales de Apple Wallet (Fase 3 de la tarjeta) ─────
//
// Se corre en la computadora de quien administra Xabor, NUNCA en el servidor.
// Dos pasos, con el portal de Apple Developer en medio:
//
//   1) node scripts/apple-wallet-preparar.mjs solicitud
//      Crea una llave privada nueva y la «solicitud de certificado» (CSR) que
//      se sube a Apple. Las dos quedan en %USERPROFILE%\.xabor\apple-wallet\
//      (fuera del repo, que es público). La llave nunca sale de ahí.
//
//   2) node scripts/apple-wallet-preparar.mjs variable <pass.cer> <AppleWWDRCAG4.cer>
//      Con el certificado que da Apple y el intermedio WWDR G4 de Apple, arma
//      el valor de APPLE_WALLET_CREDENCIALES, lo revisa con la MISMA revisión
//      que hace el servidor y lo deja en el portapapeles para pegarlo en
//      Railway. No lo imprime en pantalla ni lo guarda en ningún archivo.
//
// Ver docs/rewards-apple-wallet.md.
import { generateKeyPairSync, createPrivateKey, X509Certificate } from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { spawnSync } from 'child_process';
import forge from 'node-forge';

const CARPETA = process.env.XABOR_APPLE_WALLET_DIR || join(homedir(), '.xabor', 'apple-wallet');
const LLAVE = join(CARPETA, 'llave-pase.pem');
const SOLICITUD = join(CARPETA, 'solicitud.certSigningRequest');
const OID_UID = '0.9.2342.19200300.100.1.1';

const salir = (texto) => { console.error(`\n✖ ${texto}\n`); process.exit(1); };

function solicitud(reemplazar) {
  if (existsSync(LLAVE) && !reemplazar) {
    salir(`Ya hay una llave en ${LLAVE}.\n  Si el certificado de Apple ya se hizo con ella, sigue con el paso «variable».\n  Para empezar de cero (otra llave, otro certificado): agrega --reemplazar.`);
  }
  mkdirSync(CARPETA, { recursive: true });
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const csr = forge.pki.createCertificationRequest();
  csr.publicKey = forge.pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' }));
  csr.setSubject([{ name: 'commonName', value: 'Xabor Rewards' }, { name: 'countryName', value: 'MX' }]);
  csr.sign(forge.pki.privateKeyFromPem(privateKey.export({ type: 'pkcs1', format: 'pem' })), forge.md.sha256.create());
  writeFileSync(LLAVE, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  writeFileSync(SOLICITUD, forge.pki.certificationRequestToPem(csr));
  console.log(`\n✔ Listo.
  Llave privada (no se comparte, no se sube a ningún lado): ${LLAVE}
  Solicitud para Apple:                                     ${SOLICITUD}

Siguiente: en developer.apple.com → Certificates, Identifiers & Profiles →
Identifiers → tu Pass Type ID → «Create Certificate», sube la solicitud y
descarga el certificado (pass.cer). Luego:

  node scripts/apple-wallet-preparar.mjs variable <ruta de pass.cer> <ruta de AppleWWDRCAG4.cer>
`);
}

// Apple entrega los .cer en DER; también se aceptan en PEM.
function certificadoPem(ruta, que) {
  let buf;
  try { buf = readFileSync(ruta); } catch { salir(`No pude leer ${que}: ${ruta}`); }
  try { return new X509Certificate(buf).toString(); } catch { salir(`${que} no es un certificado: ${ruta}`); }
}

async function variable(rutaPase, rutaWwdr) {
  if (!rutaPase || !rutaWwdr) salir('Uso: node scripts/apple-wallet-preparar.mjs variable <pass.cer> <AppleWWDRCAG4.cer>');
  if (!existsSync(LLAVE)) salir(`No encuentro la llave en ${LLAVE}. ¿Corriste primero el paso «solicitud» en esta computadora?`);
  const certificado = certificadoPem(rutaPase, 'el certificado del pase');
  const wwdr = certificadoPem(rutaWwdr, 'el certificado WWDR');
  const llave = createPrivateKey(readFileSync(LLAVE, 'utf8')).export({ type: 'pkcs8', format: 'pem' });
  const sujeto = forge.pki.certificateFromPem(certificado).subject;
  const passTypeId = sujeto.getField({ type: OID_UID })?.value;
  const teamId = sujeto.getField('OU')?.value;
  if (!passTypeId || !teamId) salir('Ese certificado no es de un Pass Type ID (no trae UID ni OU).');
  if (!new X509Certificate(certificado).checkPrivateKey(createPrivateKey(llave))) {
    salir('Ese certificado no se hizo con la llave de esta computadora. Usa el certificado que salió de TU solicitud.');
  }

  const valor = Buffer.from(JSON.stringify({ pass_type_id: passTypeId, team_id: teamId, certificado, llave, wwdr })).toString('base64');
  // La misma revisión que hace el servidor al arrancar.
  process.env.APPLE_WALLET_CREDENCIALES = valor;
  const { credencialesApple } = await import('../src/services/rewardsWalletApple.js');
  const cred = credencialesApple();
  if (!cred) salir('El servidor rechazaría estas credenciales (el motivo está arriba). ¿Es el WWDR G4 de Apple?');

  // XABOR_APPLE_WALLET_COPIAR (un script de node) solo lo usa la suite, para
  // no tocar el portapapeles de quien la corre.
  const copiar = process.env.XABOR_APPLE_WALLET_COPIAR ? [process.execPath, [process.env.XABOR_APPLE_WALLET_COPIAR]]
    : process.platform === 'win32' ? ['clip', []] : process.platform === 'darwin' ? ['pbcopy', []] : ['xclip', ['-selection', 'clipboard']];
  const r = spawnSync(copiar[0], copiar[1], { input: valor });
  if (r.status !== 0) salir('No pude copiar al portapapeles. No se guardó nada.');
  console.log(`\n✔ Credenciales válidas. El valor quedó en el portapapeles (${valor.length} caracteres).
  Pass Type ID: ${cred.passTypeId}
  Equipo:       ${cred.teamId}
  Vence:        ${cred.vence.toISOString().slice(0, 10)}  ← apúntalo: antes de esa fecha hay que renovarlo

En Railway → servicio → Variables → New Variable:
  nombre: APPLE_WALLET_CREDENCIALES
  valor:  pega (Ctrl+V). Es secreto: no lo pegues en ningún otro lado.
`);
  process.exit(0);
}

const [paso, ...resto] = process.argv.slice(2);
if (paso === 'solicitud') solicitud(resto.includes('--reemplazar'));
else if (paso === 'variable') await variable(resto[0], resto[1]);
else salir('Uso:\n  node scripts/apple-wallet-preparar.mjs solicitud\n  node scripts/apple-wallet-preparar.mjs variable <pass.cer> <AppleWWDRCAG4.cer>');

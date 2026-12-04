// Piezas de prueba para Apple Wallet: un WWDR y un certificado «Pass Type ID»
// falsos (generados aquí, nunca reales), y la revisión de la firma de un
// .pkpass como la hace el iPhone. Las usan fase-rewards-apple-wallet.mjs y
// sus mordidas. Nada de esto sale a internet.
import { generateKeyPairSync, createHash, createVerify, X509Certificate } from 'crypto';
import forge from 'node-forge';
import AdmZip from 'adm-zip';

export const OID_UID = '0.9.2342.19200300.100.1.1';

function llaves() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    privadaForge: forge.pki.privateKeyFromPem(privateKey.export({ type: 'pkcs1', format: 'pem' })),
    publicaForge: forge.pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' })),
  };
}

function certificado({ sujeto, emisor, publica, firma, serie, extensiones, desde = -1, hasta = 365 }) {
  const c = forge.pki.createCertificate();
  c.publicKey = publica;
  c.serialNumber = serie;
  c.validity.notBefore = new Date(Date.now() + desde * 86400_000);
  c.validity.notAfter = new Date(Date.now() + hasta * 86400_000);
  c.setSubject(sujeto);
  c.setIssuer(emisor);
  c.setExtensions(extensiones);
  c.sign(firma, forge.md.sha256.create());
  return forge.pki.certificateToPem(c);
}

/** Un WWDR de prueba (autoridad) con su llave. */
export function crearWwdr(nombre = 'WWDR de prueba') {
  const k = llaves();
  const sujeto = [{ name: 'commonName', value: nombre }, { shortName: 'OU', value: 'G4' }, { name: 'organizationName', value: 'Suite' }];
  const pem = certificado({
    sujeto, emisor: sujeto, publica: k.publicaForge, firma: k.privadaForge, serie: '01',
    extensiones: [{ name: 'basicConstraints', cA: true, critical: true }, { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true }],
    hasta: 3650,
  });
  return { pem, sujeto, llave: k };
}

/** Un certificado «Pass Type ID» emitido por `wwdr`. */
export function crearCertificadoPase(wwdr, { passTypeId, teamId, desde = -1, hasta = 365, serie = '1a2b' }) {
  const k = llaves();
  const pem = certificado({
    sujeto: [
      { type: OID_UID, value: passTypeId },
      { name: 'commonName', value: `Pass Type ID: ${passTypeId}` },
      { shortName: 'OU', value: teamId },
      { name: 'organizationName', value: 'Suite' },
      { name: 'countryName', value: 'MX' },
    ],
    emisor: wwdr.sujeto, publica: k.publicaForge, firma: wwdr.llave.privadaForge, serie,
    extensiones: [{ name: 'basicConstraints', cA: false }, { name: 'keyUsage', digitalSignature: true, critical: true },
      { name: 'extKeyUsage', clientAuth: true }],
    desde, hasta,
  });
  return { pem, llavePem: k.pem };
}

/** Un certificado de servidor TLS autofirmado (para el APNs simulado). */
export function crearCertificadoServidor() {
  const k = llaves();
  const sujeto = [{ name: 'commonName', value: '127.0.0.1' }];
  const pem = certificado({
    sujeto, emisor: sujeto, publica: k.publicaForge, firma: k.privadaForge, serie: '02',
    extensiones: [{ name: 'subjectAltName', altNames: [{ type: 7, ip: '127.0.0.1' }] }],
  });
  return { pem, llavePem: k.pem };
}

export function credencialesJson({ passTypeId, teamId, cert, llave, wwdr }) {
  return JSON.stringify({ pass_type_id: passTypeId, team_id: teamId, certificado: cert, llave, wwdr });
}

/**
 * Abre un .pkpass y lo revisa como el iPhone: cada archivo está en el
 * manifiesto con su SHA-1, el manifiesto no trae archivos de más, y la firma
 * PKCS#7 separada es del certificado del pase, emitido por el WWDR dado, con
 * el resumen SHA-256 del manifiesto. Devuelve { archivos, pase, firmante }.
 */
export function revisarPkpass(buffer, { wwdrPem, certPem }) {
  const zip = new AdmZip(buffer);
  const archivos = {};
  for (const e of zip.getEntries()) archivos[e.entryName] = e.getData();
  const manifiesto = JSON.parse(archivos['manifest.json'].toString('utf8'));
  // Sin icon.png el iPhone no acepta el pase.
  if (!archivos['icon.png']) throw new Error('el pase no trae icon.png');
  const nombres = Object.keys(archivos).filter((n) => n !== 'manifest.json' && n !== 'signature').sort();
  if (JSON.stringify(Object.keys(manifiesto).sort()) !== JSON.stringify(nombres)) {
    throw new Error(`el manifiesto no cubre exactamente los archivos: ${Object.keys(manifiesto)} vs ${nombres}`);
  }
  for (const n of nombres) {
    const h = createHash('sha1').update(archivos[n]).digest('hex');
    if (manifiesto[n] !== h) throw new Error(`el SHA-1 de ${n} no coincide`);
  }

  const p7 = forge.pkcs7.messageFromAsn1(forge.asn1.fromDer(forge.util.createBuffer(archivos.signature.toString('binary'))));
  if (p7.rawCapture.content) throw new Error('la firma no es separada (trae el contenido)');
  const certs = p7.certificates.map((c) => forge.pki.certificateToPem(c));
  const norm = (p) => new X509Certificate(p).fingerprint256;
  if (!certs.map(norm).includes(norm(certPem))) throw new Error('la firma no trae el certificado del pase');
  if (!certs.map(norm).includes(norm(wwdrPem))) throw new Error('la firma no trae el WWDR');

  const infos = p7.rawCapture.signerInfos;
  if (!infos || infos.length !== 1) throw new Error('debe haber un solo firmante');
  const si = infos[0].value;
  // SignerInfo: version, issuerAndSerial, digestAlgorithm, [0] atributos, algoritmo, firma
  const algDigest = forge.asn1.derToOid(si[2].value[0].value);
  if (algDigest !== forge.pki.oids.sha256) throw new Error(`resumen ${algDigest}, se esperaba SHA-256`);
  const attrs = si[3];
  if (attrs.tagClass !== forge.asn1.Class.CONTEXT_SPECIFIC || attrs.type !== 0) throw new Error('faltan los atributos firmados');
  let digest = null;
  let tipo = null;
  let fecha = null;
  for (const a of attrs.value) {
    const oid = forge.asn1.derToOid(a.value[0].value);
    const v = a.value[1].value[0];
    if (oid === forge.pki.oids.messageDigest) digest = Buffer.from(v.value, 'binary').toString('hex');
    if (oid === forge.pki.oids.contentType) tipo = forge.asn1.derToOid(v.value);
    if (oid === forge.pki.oids.signingTime) fecha = v.value;
  }
  if (tipo !== forge.pki.oids.data) throw new Error('contentType no es «data»');
  if (!fecha) throw new Error('falta signingTime');
  const esperado = createHash('sha256').update(archivos['manifest.json']).digest('hex');
  if (digest !== esperado) throw new Error('el resumen firmado no es el del manifiesto');
  // La firma va sobre los atributos codificados como SET.
  const comoSet = forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SET, true, attrs.value);
  const der = Buffer.from(forge.asn1.toDer(comoSet).getBytes(), 'binary');
  const firma = Buffer.from(si[5].value, 'binary');
  const cert = new X509Certificate(certPem);
  if (!createVerify('RSA-SHA256').update(der).verify(cert.publicKey, firma)) throw new Error('la firma no es válida');
  if (!cert.checkIssued(new X509Certificate(wwdrPem))) throw new Error('el certificado no es de ese WWDR');
  return { archivos, pase: JSON.parse(archivos['pass.json'].toString('utf8')), manifiesto };
}

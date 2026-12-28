// Makes the list of the newest version (latest.yml of electron-builder) ready to be handed out: adds the zip and what is new, and signs it.
// The program refuses a list without a valid signature.
//   node tools/sign-release.mjs new-key <private key file>                     prints the public key for apps/desktop/src/main/updates.ts
//   node tools/sign-release.mjs <release folder> <private key file> <notes.txt>
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const [a, b, c] = process.argv.slice(2), desktop = new URL('../apps/desktop/', import.meta.url);
if (a === 'new-key') {
  if (!b || existsSync(b)) throw new Error('给出一个还不存在的文件名');
  const { privateKey } = generateKeyPairSync('ed25519'); writeFileSync(b, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
  console.log(createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).toString('base64'));
} else {
  if (!a || !b || !c) throw new Error('用法见文件开头');
  const yaml = createRequire(new URL('package.json', desktop))('yaml'), { signedText, genuine } = await import(new URL('src/main/updates.ts', desktop).href);
  const list = join(a, 'latest.yml'), y = yaml.parse(readFileSync(list, 'utf8')), size = (f) => statSync(join(a, f)).size;
  const sha = (f) => createHash('sha512').update(readFileSync(join(a, f))).digest('base64'), f = y.files[0], zip = `SmartPresales-${y.version}-win-x64.zip`;
  if (sha(f.url) !== f.sha512) throw new Error('安装包和 latest.yml 对不上');
  const file = { url: f.url, sha512: f.sha512, size: size(f.url) };
  const r = { version: y.version, notes: readFileSync(c, 'utf8').replace(/\r/g, '').trim(), signature: '', file, ...(existsSync(join(a, zip)) ? { zip: { url: zip, sha512: sha(zip), size: size(zip) } } : {}) };
  r.signature = sign(null, Buffer.from(signedText(r), 'utf8'), createPrivateKey(readFileSync(b))).toString('base64');
  if (!genuine(r)) throw new Error('签名用的钥匙和程序里的公钥不是一对');
  writeFileSync(list, yaml.stringify({ version: y.version, files: [file], path: file.url, sha512: file.sha512, releaseDate: y.releaseDate, notes: r.notes, ...(r.zip ? { zip: r.zip } : {}), signature: r.signature }, { lineWidth: 0 }));
  console.log(`${y.version} 已签名：${file.url}${r.zip ? '、' + zip : ''}`);
}

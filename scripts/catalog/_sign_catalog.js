'use strict';
/* ==================================================================
   离线签名脚本 —— 给**发布方**用，把一份目录 JSON 签成带签名的目录。
   ★★ 本脚本**不进包**：`package.json` 的 `build.files` 是纯白名单，`scripts/**` 不在其中。
      （`cloud/**` 在名单里，所以签名能力绝不能放进 `cloud/` —— 见 M8 交付包 §3 L1。）

   用法（在仓库根）：
     node scripts/catalog/_sign_catalog.js <catalog.json> <private.pem> [out.json]

   约定（与 cloud/verify.js 同源同码）：
     · 签名载荷 = cloud/verify.js 的 signaturePayload(entries) = canonicalJson({ v: 1, entries })
     · checksum  = cloud/verify.js 的 entryDigest(raw) = 'sha256:' + sha256(canonicalJson(raw 去掉 checksum))
     · 输出形态  = { v:1, alg:'ed25519', signature:<base64>, entries:[...] }
       （本脚本会**先补齐每条缺失的 checksum**，再算签名 —— 发布方只管写业务字段）

   私钥**绝不进仓库**（示例：D:/project/glean-catalog-keys/catalog-private.pem）。
   ================================================================== */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const V = require(path.join('..', '..', 'cloud', 'verify.js'));

function main() {
  const argv = process.argv.slice(2);
  if (argv.length < 2) {
    console.error('用法：node scripts/catalog/_sign_catalog.js <catalog.json> <private.pem> [out.json]');
    process.exit(2);
  }
  const inP = argv[0];
  const keyP = argv[1];
  const outP = argv[2] || inP.replace(/\.json$/i, '') + '.signed.json';

  const rawDoc = JSON.parse(fs.readFileSync(inP, 'utf8'));
  const entries = Array.isArray(rawDoc) ? rawDoc : (Array.isArray(rawDoc.entries) ? rawDoc.entries : null);
  if (!entries) { console.error('输入必须是数组或 { entries: [...] }'); process.exit(2); }

  // ① 补齐 / 校验 checksum
  let filled = 0;
  const signed = entries.map((e) => {
    const copy = Object.assign({}, e);
    const r = V.verifyEntryChecksum(copy);
    if (r.status === 'skip') { copy.checksum = V.entryDigest(copy); filled++; }
    else if (r.status === 'fail') {
      console.error('checksum 与内容不符，拒绝签名：' + String(copy.id || '(无 id)'));
      process.exit(3);
    }
    return copy;
  });

  // ② 签名
  const payload = V.signaturePayload(signed);
  const prv = fs.readFileSync(keyP, 'utf8');
  const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), prv).toString('base64');

  const doc = { v: V.SIG_PAYLOAD_V, alg: V.SIG_ALG, signature: sig, entries: signed };
  fs.writeFileSync(outP, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  console.error('已签名 ' + signed.length + ' 条（补 checksum ' + filled + ' 条）→ ' + outP);
}

main();

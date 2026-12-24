import fs from 'node:fs';
import path from 'node:path';

function escapePdfText(str) {
  return str.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildTextPdf(pages) {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = addObj(''); // placeholder 1
  const pagesId = addObj(''); // placeholder 2
  const fontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  const pageIds = [];
  for (const lines of pages) {
    const streamLines = ['BT', '/F1 11 Tf', '50 760 Td', '15 TL'];
    for (const line of lines) {
      streamLines.push(`(${escapePdfText(line)}) Tj T*`);
    }
    streamLines.push('ET');
    const stream = streamLines.join('\n');
    const contentId = addObj(`<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(out, 'utf8'));
    out += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(out, 'utf8');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, 'utf8');
}

const outPath = path.resolve(process.cwd(), 'eval/corpus/security_operations.pdf');
const pdf = buildTextPdf([
  [
    'Quillion Security Operations Handbook - Page 1',
    'Secret Encryption: Optional AI API keys are encrypted at rest with AES-256-GCM.',
    'The master key is stored outside Git inside secrets/master.key with 0600 permissions.',
    'Admin endpoints never return raw API keys; they expose only has_api_key boolean flags.',
    'SSRF Protection: Admin AI endpoint URLs are restricted to a server host allowlist.',
    'Blocked destinations include database port 5432, SSH port 22, and link-local 169.254.0.0/16.',
  ],
  [
    'Quillion Security Operations Handbook - Page 2',
    'CI/CD Policy: GitHub Actions runs exclusively on ubuntu-latest hosted runners.',
    'No self-hosted runner is attached to the public repository to protect the private LAN.',
    'Backups: Nightly host scripts execute pg_dump --format=custom for PostgreSQL 16.',
    'Uploaded document files under /data/uploads are archived alongside the database dump.',
    'Rate Limits: Auth login and register allow 15 requests per minute per client IP.',
  ],
]);
fs.writeFileSync(outPath, pdf);
console.log(`Generated ${outPath} (${pdf.length} bytes)`);

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sections as MANUAL_SECTIONS } from './sections.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const JSZip = require(path.join(repoRoot, 'apps/api/node_modules/jszip'));

const VERSION = '1.0.0';
const UPDATED_LABEL = 'December 2026';
const DESCRIPTION = 'Connect to your workspace, upload documents and check answers against their sources. Includes the Windows app and a guide for administrators.';
const OUTPUT_DIR = here;
const WEB_MANUAL_DIR = path.join(repoRoot, 'apps/web/public/assets/manual');
const LOGO_LIGHT_SVG_PATH = path.join(repoRoot, 'apps/web/public/assets/brand/quillion-logo-light-bg.svg');
const LOGO_DARK_SVG_PATH = path.join(repoRoot, 'apps/web/public/assets/brand/quillion-logo-dark-bg.svg');
const sharp = require(path.join(repoRoot, 'apps/desktop/node_modules/sharp'));

// Keep the same screenshots, aspect ratios and captions in both editions.
const screens = MANUAL_SECTIONS.flatMap((s) => s.blocks.filter((b) => b.type === 'screen'));
for (const [index, screen] of screens.entries()) {
  screen.png = fs.readFileSync(path.join(here, 'screens', screen.name + '.png'));
  const { width, height } = await sharp(screen.png).metadata();
  screen.height = screen.width * height / width;
  screen.rId = 'rId' + (index + 4);
}

function escXml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function escHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function wParagraph(text, opts = {}) {
  const {
    style = '',
    bold = false,
    italic = false,
    color = '1F2937',
    size = 20, // half-points => 10pt
    spaceBefore = 0,
    spaceAfter = 100,
    align = 'left',
    indentLeft = 0,
    hanging = 0,
    bottomBorder = false,
    link, bookmark, pageBreak = false,
  } = opts;

  const pPr = [
    style ? `<w:pStyle w:val="${style}"/>` : '',
    pageBreak ? '<w:pageBreakBefore/>' : '',
    bottomBorder
      ? '<w:pBdr><w:bottom w:val="single" w:sz="10" w:space="4" w:color="2EA078"/></w:pBdr>'
      : '',
    `<w:spacing w:before="${spaceBefore}" w:after="${spaceAfter}" w:line="${text ? 252 : 36}" w:lineRule="${text ? 'auto' : 'exact'}"/>`,
    indentLeft || hanging
      ? `<w:ind w:left="${indentLeft}"${hanging ? ` w:hanging="${hanging}"` : ''}/>`
      : '',
    `<w:jc w:val="${align}"/>`,
  ].join('');

  const rPr = [
    `<w:rFonts w:ascii="Segoe UI" w:hAnsi="Segoe UI" w:cs="Segoe UI"/>`,
    bold ? '<w:b/>' : '',
    italic ? '<w:i/>' : '',
    `<w:color w:val="${color}"/>`,
    `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`,
  ].join('');

  let run = `<w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${escXml(text)}</w:t></w:r>`;
  if (link) run = `<w:hyperlink w:anchor="chapter_${link}">${run}</w:hyperlink>`;
  if (bookmark) run = `<w:bookmarkStart w:id="${bookmark}" w:name="chapter_${bookmark}"/>${run}<w:bookmarkEnd w:id="${bookmark}"/>`;
  return `<w:p><w:pPr>${pPr}</w:pPr>${run}</w:p>`;
}

function wCallout(label, text) {
  return `
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="10080" w:type="dxa"/>
        <w:tblBorders>
          <w:top w:val="single" w:sz="4" w:space="0" w:color="D1EAE0"/>
          <w:bottom w:val="single" w:sz="4" w:space="0" w:color="D1EAE0"/>
          <w:right w:val="single" w:sz="4" w:space="0" w:color="D1EAE0"/>
          <w:left w:val="single" w:sz="24" w:space="0" w:color="2EA078"/>
        </w:tblBorders>
        <w:tblCellMar>
          <w:top w:w="120" w:type="dxa"/>
          <w:bottom w:w="120" w:type="dxa"/>
          <w:left w:w="180" w:type="dxa"/>
          <w:right w:w="160" w:type="dxa"/>
        </w:tblCellMar>
      </w:tblPr>
      <w:tblGrid><w:gridCol w:w="10080"/></w:tblGrid>
      <w:tr><w:trPr><w:cantSplit/></w:trPr>
        <w:tc>
          <w:tcPr>
            <w:tcW w:w="10080" w:type="dxa"/>
            <w:shd w:val="clear" w:color="auto" w:fill="F0FAF6"/>
          </w:tcPr>
          ${wParagraph(label, { bold: true, color: '0F5A41', size: 19, spaceAfter: 40 })}
          ${wParagraph(text, { color: '1F2937', size: 19, spaceAfter: 0 })}
        </w:tc>
      </w:tr>
    </w:tbl>
    ${wParagraph('', { size: 6, spaceAfter: 55 })}
  `;
}

function wTable(headers, rows) {
  const colCount = headers.length;
  const colWidths = colCount === 2 ? [2880, 7200] : headers.map(() => Math.floor(10080 / colCount));
  const gridCols = colWidths.map((w) => `<w:gridCol w:w="${w}"/>`).join('');

  const headerCells = headers
    .map(
      (h, idx) => `
      <w:tc>
        <w:tcPr>
          <w:tcW w:w="${colWidths[idx]}" w:type="dxa"/>
          <w:shd w:val="clear" w:color="auto" w:fill="1F1F1E"/>
        </w:tcPr>
        ${wParagraph(h, { bold: true, color: 'F4F4F2', size: 18, spaceBefore: 20, spaceAfter: 20 })}
      </w:tc>`,
    )
    .join('');

  const bodyRows = rows
    .map((row, rIdx) => {
      const fill = rIdx % 2 === 1 ? 'F7F8F7' : 'FFFFFF';
      const cells = row
        .map(
          (cell, cIdx) => `
          <w:tc>
            <w:tcPr>
              <w:tcW w:w="${colWidths[cIdx]}" w:type="dxa"/>
              <w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>
            </w:tcPr>
            ${wParagraph(cell, {
              bold: cIdx === 0,
              color: cIdx === 0 ? '141413' : '374151',
              size: 18,
              spaceBefore: 16,
              spaceAfter: 16,
            })}
          </w:tc>`,
        )
        .join('');
      return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells}</w:tr>`;
    })
    .join('');

  return `
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="10080" w:type="dxa"/>
        <w:tblBorders>
          <w:top w:val="single" w:sz="6" w:space="0" w:color="D4D4D0"/>
          <w:bottom w:val="single" w:sz="6" w:space="0" w:color="D4D4D0"/>
          <w:left w:val="single" w:sz="4" w:space="0" w:color="E5E5E1"/>
          <w:right w:val="single" w:sz="4" w:space="0" w:color="E5E5E1"/>
          <w:insideH w:val="single" w:sz="4" w:space="0" w:color="E5E5E1"/>
          <w:insideV w:val="single" w:sz="4" w:space="0" w:color="E5E5E1"/>
        </w:tblBorders>
        <w:tblCellMar>
          <w:top w:w="80" w:type="dxa"/>
          <w:bottom w:w="80" w:type="dxa"/>
          <w:left w:w="130" w:type="dxa"/>
          <w:right w:w="130" w:type="dxa"/>
        </w:tblCellMar>
      </w:tblPr>
      <w:tblGrid>${gridCols}</w:tblGrid>
      <w:tr><w:trPr><w:tblHeader/></w:trPr>${headerCells}</w:tr>
      ${bodyRows}
    </w:tbl>
    ${wParagraph('', { size: 6, spaceAfter: 55 })}
  `;
}

function wImageParagraph(rId, widthEmu, heightEmu, name, spaceAfter = 140) {
  const id = Number(rId.slice(3));
  return `<w:p>
    <w:pPr><w:keepNext/><w:spacing w:before="40" w:after="${spaceAfter}"/>${id === 3 ? '' : '<w:jc w:val="center"/>'}</w:pPr>
    <w:r>
      <w:drawing>
        <wp:inline distT="0" distB="0" distL="0" distR="0"
                   xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
          <wp:extent cx="${widthEmu}" cy="${heightEmu}"/>
          <wp:docPr id="${id}" name="${escXml(name)}" descr="${escXml(name)}"/>
          <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
            <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
              <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                <pic:nvPicPr>
                  <pic:cNvPr id="${id}" name="${escXml(name)}"/>
                  <pic:cNvPicPr/>
                </pic:nvPicPr>
                <pic:blipFill>
                  <a:blip r:embed="${rId}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/>
                  <a:stretch><a:fillRect/></a:stretch>
                </pic:blipFill>
                <pic:spPr>
                  <a:xfrm><a:off x="0" y="0"/><a:ext cx="${widthEmu}" cy="${heightEmu}"/></a:xfrm>
                  <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
                </pic:spPr>
              </pic:pic>
            </a:graphicData>
          </a:graphic>
        </wp:inline>
      </w:drawing>
    </w:r>
  </w:p>`;
}

async function renderLogoPng(svgPath, widthPx) {
  const svgRaw = fs
    .readFileSync(svgPath, 'utf8')
    .replace(/<metadata>[\s\S]*?<\/metadata>/gi, '')
    .replace(/\s+xmlns:c2pa="[^"]*"/gi, '');
  return sharp(Buffer.from(svgRaw, 'utf8'), { density: 384 })
    .resize({ width: widthPx })
    .png()
    .toBuffer();
}

async function buildDocx(outPath) {
  const parts = [];
  const logoDarkPng = await renderLogoPng(LOGO_DARK_SVG_PATH, 642); // 214x60 @ 3x => 642x180

  // Cover Page (uses exact Quillion dark wordmark image â€” matching sidebar!)
  parts.push(`
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="10080" w:type="dxa"/>
        <w:tblBorders>
          <w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/><w:right w:val="none"/>
        </w:tblBorders>
        <w:tblCellMar>
          <w:top w:w="480" w:type="dxa"/>
          <w:bottom w:w="480" w:type="dxa"/>
          <w:left w:w="420" w:type="dxa"/>
          <w:right w:w="420" w:type="dxa"/>
        </w:tblCellMar>
      </w:tblPr>
      <w:tblGrid><w:gridCol w:w="10080"/></w:tblGrid>
      <w:tr>
        <w:tc>
          <w:tcPr>
            <w:tcW w:w="10080" w:type="dxa"/>
            <w:shd w:val="clear" w:color="auto" w:fill="141413"/>
          </w:tcPr>
          ${wParagraph('USER MANUAL', { bold: true, color: '34D399', size: 19, spaceAfter: 180 })}
          ${wImageParagraph('rId3', 2568000, 720000, 'Quillion Logo', 180)}
          ${wParagraph('Private LAN Knowledge Assistant', { color: 'D4D4D0', size: 30, spaceAfter: 240 })}
          ${wParagraph(DESCRIPTION, { color: 'D4D4D0', size: 21, spaceAfter: 260 })}
          ${wParagraph(`Version ${VERSION}   Â·   ${UPDATED_LABEL}   Â·   Web & Windows`, { bold: true, color: '34D399', size: 18, spaceAfter: 0 })}
        </w:tc>
      </w:tr>
    </w:tbl>
  `);
  parts.push(wParagraph('', { size: 12, spaceAfter: 240 }));
  parts.push(wParagraph('Contents', { bold: true, color: '141413', size: 26, spaceBefore: 120, spaceAfter: 120, bottomBorder: true }));
  for (const [i, s] of MANUAL_SECTIONS.entries()) {
    parts.push(wParagraph(s.title, { link: i + 1, color: '374151', size: 19, spaceAfter: 32, indentLeft: 180 }));
  }

  // Body Sections
  for (const [i, section] of MANUAL_SECTIONS.entries()) {
    parts.push(
      wParagraph(section.title, {
        style: 'Heading1',
        pageBreak: true,
        bookmark: i + 1,
        bold: true,
        color: '141413',
        size: 30,
        spaceBefore: 0,
        spaceAfter: 90,
        bottomBorder: true,
      }),
    );
    parts.push(wParagraph(section.lead, { color: '374151', size: 20, spaceAfter: 120 }));

    for (const block of section.blocks) {
      if (block.type === 'h2') {
        parts.push(
          wParagraph(block.text, {
            style: 'Heading2',
            bold: true,
            color: '0F5A41',
            size: 23,
            spaceBefore: 140,
            spaceAfter: 60,
          }),
        );
      } else if (block.type === 'screen') {
        parts.push(wImageParagraph(block.rId, Math.round(block.width * 914400), Math.round(block.height * 914400), block.caption, 60));
        parts.push(wParagraph(block.caption, { align: 'center', size: 17, color: '4B625A', spaceAfter: 130 }));
      } else if (block.type === 'table') {
        parts.push(wTable(block.headers, block.rows));
      } else if (block.type === 'callout') {
        parts.push(wCallout(block.label, block.text));
      } else if (block.type === 'list') {
        block.items.forEach((item, i) => {
          const prefix = block.ordered ? `${i + 1}.  ` : 'â€¢  ';
          parts.push(
            wParagraph(`${prefix}${item}`, {
              color: '1F2937',
              size: 19,
              spaceAfter: 60,
              indentLeft: 320,
              hanging: 220,
            }),
          );
        });
        parts.push(wParagraph('', { size: 4, spaceAfter: 40 }));
      }
    }
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${parts.join('\n')}
    <w:sectPr>
      <w:footerReference w:type="default" r:id="rId2"/>
      <w:pgSz w:w="12240" w:h="15840"/>
      <w:pgMar w:top="900" w:right="1080" w:bottom="990" w:left="1080" w:header="720" w:footer="540" w:gutter="0"/>
      <w:titlePg/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:rPr><w:rFonts w:ascii="Segoe UI" w:hAnsi="Segoe UI" w:cs="Segoe UI"/><w:sz w:val="20"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/><w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:outlineLvl w:val="0"/></w:pPr>
    <w:rPr><w:b/><w:color w:val="141413"/><w:sz w:val="30"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/><w:basedOn w:val="Normal"/>
    <w:pPr><w:keepNext/><w:outlineLvl w:val="1"/></w:pPr>
    <w:rPr><w:b/><w:color w:val="0F5A41"/><w:sz w:val="23"/></w:rPr>
  </w:style>
</w:styles>`;

  const footerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p>
    <w:pPr>
      <w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="D4D4D0"/></w:pBdr>
      <w:jc w:val="center"/>
    </w:pPr>
    <w:r><w:rPr><w:rFonts w:ascii="Segoe UI" w:hAnsi="Segoe UI"/><w:color w:val="787872"/><w:sz w:val="16"/></w:rPr>
      <w:t xml:space="preserve">Quillion v${VERSION} â€” User Manual  Â·  Page </w:t>
    </w:r>
    <w:fldSimple w:instr=" PAGE "><w:r><w:rPr><w:color w:val="787872"/><w:sz w:val="16"/></w:rPr><w:t>1</w:t></w:r></w:fldSimple>
  </w:p>
</w:ftr>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo-dark.png"/>
  ${screens.map((s) => `<Relationship Id="${s.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${s.name}.png"/>`).join('\n')}
</Relationships>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('word/document.xml', documentXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/footer1.xml', footerXml);
  zip.file('word/media/logo-dark.png', logoDarkPng);
  for (const screen of screens) zip.file('word/media/' + screen.name + '.png', screen.png);
  zip.file('word/_rels/document.xml.rels', docRelsXml);

  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.writeFileSync(outPath, buf);
}

function buildHtmlForPdf() {
  const cleanSvg = (filePath) =>
    fs.existsSync(filePath)
      ? fs
          .readFileSync(filePath, 'utf8')
          .replace(/<metadata>[\s\S]*?<\/metadata>/gi, '')
          .replace(/\s+xmlns:c2pa="[^"]*"/gi, '')
      : '';
  const logoLightSvg = cleanSvg(LOGO_LIGHT_SVG_PATH);
  const logoDarkSvg = cleanSvg(LOGO_DARK_SVG_PATH);

  const tocHtml = MANUAL_SECTIONS.map(
    (s) => `<li><a href="#${s.id}">${escHtml(s.title)}</a></li>`,
  ).join('');

  const sectionsHtml = MANUAL_SECTIONS.map((s) => {
    const body = s.blocks
      .map((b) => {
        if (b.type === 'h2') return `<h3>${escHtml(b.text)}</h3>`;
        if (b.type === 'screen') {
          return `<figure><img width="${Math.round(b.width * 96)}" alt="${escHtml(b.caption)}" src="data:image/png;base64,${b.png.toString('base64')}"><figcaption>${escHtml(b.caption)}</figcaption></figure>`;
        }
        if (b.type === 'callout') {
          return `<div class="callout"><strong>${escHtml(b.label)}</strong><p>${escHtml(b.text)}</p></div>`;
        }
        if (b.type === 'table') {
          const th = b.headers.map((h) => `<th>${escHtml(h)}</th>`).join('');
          const tr = b.rows
            .map((r) => `<tr>${r.map((c, i) => `<td${i === 0 ? ' class="key-col"' : ''}>${escHtml(c)}</td>`).join('')}</tr>`)
            .join('');
          return `<table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table>`;
        }
        if (b.type === 'list') {
          const tag = b.ordered ? 'ol' : 'ul';
          return `<${tag}>${b.items.map((it) => `<li>${escHtml(it)}</li>`).join('')}</${tag}>`;
        }
        return '';
      })
      .join('\n');

    return `<section id="${s.id}"><a class="back" href="#contents">Contents</a><h2>${escHtml(s.title)}</h2><p class="lead">${escHtml(s.lead)}</p>${body}</section>`;
  }).join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Quillion v${VERSION} â€” User Manual</title>
  <style>
    @page {
      size: letter;
      margin: 0.6in 0.7in 0.68in;
      @bottom-left { content: 'Quillion  Â·  User Manual  Â·  v${VERSION}'; font: 8.5pt 'Segoe UI'; color: #606861; }
      @bottom-right { content: counter(page) '  /  ' counter(pages); font: 8.5pt 'Segoe UI'; color: #606861; }
    }
    @page :first {
      margin: 0.55in;
      @bottom-left { content: none; }
      @bottom-right { content: none; }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
      color: #1f2937;
      font-size: 10.5pt;
      line-height: 1.5;
      background: #ffffff;
    }
    .cover {
      background: #141413;
      color: #f4f4f2;
      border-radius: 16px;
      padding: 44px 40px 40px;
      margin-bottom: 26px;
    }
    .cover-kicker {
      font-size: 9pt;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #34d399;
      font-weight: 700;
      margin-bottom: 18px;
    }
    .cover-logo svg {
      height: 56px;
      width: auto;
      display: block;
      margin: 0 0 12px;
    }
    .cover-sub {
      margin: 6px 0 18px;
      font-size: 15.5pt;
      color: #d4d4d0;
      font-weight: 400;
    }
    .cover-desc {
      margin: 0 0 26px;
      font-size: 10.5pt;
      color: #d4d4d0;
      max-width: 560px;
    }
    .cover-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }
    .pill {
      display: inline-block;
      padding: 5px 12px;
      border-radius: 999px;
      font-size: 8.5pt;
      font-weight: 600;
      background: #0f3829;
      color: #8ee3c0;
      border: 1px solid #2ea078;
    }
    .toc-wrap {
      padding: 16px 24px 20px;
      border: 1px solid #e5e7eb;
      border-radius: 12px;
      background: #fafaf9;
    }
    .toc-brand {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 14px;
      padding-bottom: 10px;
      border-bottom: 2px solid #2ea078;
    }
    .toc-brand svg { height: 26px; width: auto; }
    .toc-brand span { font-size: 9pt; color: #6b7280; font-weight: 600; }
    .toc-wrap h2 {
      margin: 0 0 10px;
      font-size: 13pt;
      border: none;
      padding: 0;
    }
    .toc {
      margin: 0;
      padding-left: 0;
      list-style: none;
      columns: 2;
      column-gap: 28px;
    }
    .toc li {
      padding: 4px 0;
      border-bottom: 1px dashed #e5e7eb;
      break-inside: avoid;
      font-size: 9.5pt;
    }
    .toc a { color: #1f2937; text-decoration: none; font-weight: 500; }
    section { break-before: page; }
    #desktop, #connect, #server-install, #library, #versions, #quickstart, #chat { line-height: 1.38; }
    .back { float: right; color: #0f5a41; font-size: 9pt; margin-top: 5px; }
    figure { margin: 12px auto; break-inside: avoid; text-align: center; }
    figure img { display: block; max-width: 100%; height: auto; margin: 0 auto; }
    figcaption { font-size: 9pt; color: #4b625a; margin-top: 5px; }
    h2 {
      margin: 0 0 12px;
      padding-bottom: 4px;
      font-size: 16pt;
      color: #141413;
      border-bottom: 2px solid #2ea078;
      break-after: avoid;
    }
    h3 {
      margin: 15px 0 6px;
      font-size: 12pt;
      color: #0f5a41;
      break-after: avoid;
    }
    .lead {
      margin: 0 0 8px;
      color: #374151;
    }
    ul, ol {
      margin: 4px 0 8px;
      padding-left: 20px;
    }
    li { margin-bottom: 5px; }
    ol li::marker { color: #0f5a41; font-weight: 600; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 6px 0 10px;
      font-size: 9.8pt;
      break-inside: avoid;
    }
    th {
      background: #1f1f1e;
      color: #f4f4f2;
      text-align: left;
      padding: 6px 10px;
      font-weight: 600;
    }
    td {
      padding: 6px 10px;
      border: 1px solid #e5e7eb;
      vertical-align: top;
    }
    tbody tr:nth-child(even) td { background: #f8f9f8; }
    .key-col {
      width: 28%;
      font-weight: 600;
      color: #141413;
    }
    .callout {
      margin: 8px 0 10px;
      padding: 9px 13px;
      border-left: 4px solid #2ea078;
      background: #f0faf6;
      border-radius: 0 8px 8px 0;
      break-inside: avoid;
    }
    .callout strong {
      display: block;
      color: #0f5a41;
      font-size: 9.4pt;
      margin-bottom: 2px;
    }
    .callout p { margin: 0; font-size: 9.8pt; }
    .footer-note {
      margin-top: 14px;
      padding-top: 8px;
      border-top: 1px solid #e5e7eb;
      font-size: 8.5pt;
      color: #787872;
      text-align: center;
      break-inside: avoid;
    }
  </style>
</head>
<body>
  <div class="cover">
    <div class="cover-kicker">User Manual</div>
    <div class="cover-logo">${logoDarkSvg}</div>
    <div class="cover-sub">Private LAN Knowledge Assistant</div>
    <p class="cover-desc">${escHtml(DESCRIPTION)}</p>
    <div class="cover-meta">
      <span class="pill">Version ${VERSION}</span>
      <span class="pill">${UPDATED_LABEL}</span>
      <span class="pill">Web &amp; Windows</span>
    </div>
  </div>

  <div class="toc-wrap" id="contents">
    <div class="toc-brand">
      ${logoLightSvg}
      <span>User Manual Â· v${VERSION}</span>
    </div>
    <h2>Contents</h2>
    <ul class="toc">${tocHtml}</ul>
  </div>

  ${sectionsHtml}

  <div class="footer-note">Quillion &nbsp;Â·&nbsp; Private LAN Knowledge Assistant &nbsp;Â·&nbsp; MIT License</div>
</body>
</html>`;
}

function findBrowser() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  return candidates.find((p) => fs.existsSync(p));
}

async function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(WEB_MANUAL_DIR, { recursive: true });

  const docxPath = path.join(OUTPUT_DIR, 'Quillion-User-Manual.docx');
  const pdfPath = path.join(OUTPUT_DIR, 'Quillion-User-Manual.pdf');

  await buildDocx(docxPath);
  console.log(`Generated ${docxPath} (${fs.statSync(docxPath).size} bytes)`);

  const browser = findBrowser();
  if (!browser) {
    throw new Error('Could not find Edge or Chrome to render PDF manual.');
  }

  // An existing Edge session can accept the launch without printing. Use a
  // private profile and only publish a PDF created by this invocation.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quillion-manual-'));
  try {
    const tmpHtml = path.join(tmp, 'manual.html');
    const tmpPdf = path.join(tmp, 'manual.pdf');
    fs.writeFileSync(tmpHtml, buildHtmlForPdf(), 'utf8');
    execFileSync(browser, [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      `--user-data-dir=${path.join(tmp, 'profile')}`,
      `--print-to-pdf=${tmpPdf}`,
      '--no-pdf-header-footer',
      pathToFileURL(tmpHtml).href,
    ], { stdio: 'pipe', timeout: 60000, windowsHide: true });
    if (!fs.readFileSync(tmpPdf).subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      throw new Error('Browser did not generate a valid PDF.');
    }
    fs.copyFileSync(tmpPdf, pdfPath);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 4 });
  }
  console.log(`Generated ${pdfPath} (${fs.statSync(pdfPath).size} bytes)`);

  // Sync both copies to apps/web/public/assets/manual/ so web & LAN serve them directly
  fs.copyFileSync(docxPath, path.join(WEB_MANUAL_DIR, 'Quillion-User-Manual.docx'));
  fs.copyFileSync(pdfPath, path.join(WEB_MANUAL_DIR, 'Quillion-User-Manual.pdf'));
  console.log(`Synced manual PDF & DOCX -> ${WEB_MANUAL_DIR}`);
}

main().catch((err) => {
  console.error('Manual build failed:', err);
  process.exit(1);
});

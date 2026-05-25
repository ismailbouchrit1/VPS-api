/**
 * generate-default-template.js
 * 
 * Génère un template PNG de base pour Pinterest si vous n'en avez pas.
 * Usage: node generate-default-template.js
 */

const sharp = require('sharp');
const fs = require('fs');

async function generateDefaultTemplate() {
  const width = 1000;
  const height = 1500;

  // Create a semi-transparent dark overlay at bottom
  const svg = `
    <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="grad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" style="stop-color:rgba(0,0,0,0);stop-opacity:0" />
          <stop offset="55%" style="stop-color:rgba(0,0,0,0);stop-opacity:0" />
          <stop offset="100%" style="stop-color:rgba(0,0,0,0.65);stop-opacity:1" />
        </linearGradient>
      </defs>
      <rect x="0" y="${height * 0.55}" width="${width}" height="${height * 0.45}" fill="url(#grad)" />
      <rect x="30" y="${height - 140}" width="6" height="80" fill="#bd081c" rx="3" />
    </svg>
  `;

  const buffer = await sharp(Buffer.from(svg))
    .png()
    .toBuffer();

  fs.mkdirSync('./templates', { recursive: true });
  fs.writeFileSync('./templates/default.png', buffer);

  console.log('✅ Default template generated: templates/default.png');
}

generateDefaultTemplate().catch(console.error);

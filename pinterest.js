/**
 * ============================================================================
 * ROUTE: /api/pinterest
 * ============================================================================
 * Handles Pinterest workflow:
 *  - Template application (Sharp overlay, ratio 2:3)
 *  - ImgBB image hosting
 *  - Pinterest API v5 pin creation
 *  - Board listing
 * ============================================================================
 */

const express = require('express');
const router = express.Router();
const axios = require('axios');
const sharp = require('sharp');
const FormData = require('form-data');
const fs = require('fs');
const path = require('path');
const { logger } = require('../server');

const TEMPLATES_DIR = process.env.TEMPLATES_DIR || './templates';

// ============================================
// TEMPLATE SYSTEM
// ============================================

async function applyTemplate(imageBuffer, templateId, recipeTitle) {
  try {
    // Load template overlay (PNG with transparency)
    const templatePath = path.join(TEMPLATES_DIR, `${templateId}.png`);
    let overlayBuffer;

    if (fs.existsSync(templatePath)) {
      overlayBuffer = fs.readFileSync(templatePath);
    } else {
      // Default: create text overlay programmatically
      logger.info(`Template ${templateId} not found, using default text overlay`);
      return createDefaultTemplate(imageBuffer, recipeTitle);
    }

    // Pinterest optimal: 1000x1500px (2:3 ratio)
    const targetWidth = 1000;
    const targetHeight = 1500;

    // Resize source image to fit
    const resizedImage = await sharp(imageBuffer)
      .resize(targetWidth, targetHeight, { fit: 'cover', position: 'center' })
      .toBuffer();

    // Resize overlay to match
    const resizedOverlay = await sharp(overlayBuffer)
      .resize(targetWidth, targetHeight, { fit: 'fill' })
      .toBuffer();

    // Composite overlay on image
    const result = await sharp(resizedImage)
      .composite([{ input: resizedOverlay, blend: 'over' }])
      .jpeg({ quality: 90 })
      .toBuffer();

    return result;

  } catch (error) {
    logger.error('Template application failed:', error);
    return createDefaultTemplate(imageBuffer, recipeTitle);
  }
}

async function createDefaultTemplate(imageBuffer, recipeTitle) {
  const width = 1000;
  const height = 1500;

  // Resize image to fill background
  const bg = await sharp(imageBuffer)
    .resize(width, height, { fit: 'cover' })
    .toBuffer();

  // Create text overlay SVG
  const svgText = `
    <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="grad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" style="stop-color:rgba(0,0,0,0);stop-opacity:0" />
          <stop offset="60%" style="stop-color:rgba(0,0,0,0);stop-opacity:0" />
          <stop offset="100%" style="stop-color:rgba(0,0,0,0.7);stop-opacity:1" />
        </linearGradient>
      </defs>
      <rect x="0" y="${height * 0.6}" width="${width}" height="${height * 0.4}" fill="url(#grad)" />
      <text x="50" y="${height - 120}" font-family="Arial, sans-serif" font-size="48" 
            font-weight="bold" fill="white" text-anchor="start">${escapeXml(recipeTitle)}</text>
      <text x="50" y="${height - 60}" font-family="Arial, sans-serif" font-size="24" 
            fill="#f0f0f0" text-anchor="start">Découvrez la recette complète →</text>
    </svg>
  `;

  const result = await sharp(bg)
    .composite([{ input: Buffer.from(svgText), blend: 'over' }])
    .jpeg({ quality: 90 })
    .toBuffer();

  return result;
}

function escapeXml(str) {
  return str.replace(/[<>&'"]/g, c => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;'
  })[c]);
}

// ============================================
// IMGBB UPLOAD
// ============================================

async function uploadToImgBB(imageBuffer, apiKey, name = 'pin') {
  try {
    const form = new FormData();
    form.append('image', imageBuffer.toString('base64'));
    form.append('name', name);

    const response = await axios.post(
      `https://api.imgbb.com/1/upload?key=${apiKey}`,
      form,
      {
        headers: form.getHeaders(),
        timeout: 30000
      }
    );

    if (response.data.success) {
      return response.data.data.url;
    }
    throw new Error('ImgBB upload failed');

  } catch (error) {
    logger.error('ImgBB upload error:', error.message);
    throw error;
  }
}

// ============================================
// PINTEREST API v5
// ============================================

async function getPinterestBoards(accessToken) {
  try {
    const response = await axios.get(
      'https://api.pinterest.com/v5/boards',
      {
        headers: {
          'Authorization': `Bearer ${accessToken}`
        },
        params: { page_size: 50 },
        timeout: 15000
      }
    );

    return (response.data.items || []).map(board => ({
      id: board.id,
      name: board.name,
      url: board.url
    }));

  } catch (error) {
    logger.error('Pinterest boards error:', error.response?.data || error.message);
    throw error;
  }
}

async function publishPin(accessToken, boardId, title, description, link, mediaUrl, altText = '') {
  try {
    const payload = {
      title: title.substring(0, 100),
      description: description.substring(0, 500),
      link: link,
      board_id: boardId,
      media_source: {
        source_type: 'image_url',
        url: mediaUrl
      },
      alt_text: altText
    };

    const response = await axios.post(
      'https://api.pinterest.com/v5/pins',
      payload,
      {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        timeout: 30000
      }
    );

    return {
      pin_id: response.data.id,
      pin_url: `https://pinterest.com/pin/${response.data.id}`,
      published_at: new Date().toISOString()
    };

  } catch (error) {
    logger.error('Pinterest publish error:', error.response?.data || error.message);
    throw error;
  }
}

// ============================================
// ROUTES
// ============================================

// List templates
router.get('/templates/list', async (req, res) => {
  try {
    const templates = [];

    if (fs.existsSync(TEMPLATES_DIR)) {
      const files = fs.readdirSync(TEMPLATES_DIR);
      files.filter(f => f.endsWith('.png')).forEach(f => {
        templates.push({
          id: f.replace('.png', ''),
          name: f.replace('.png', '').replace(/-/g, ' ').replace(/\b\w/g, l => l.toUpperCase())
        });
      });
    }

    // Always include default
    if (templates.length === 0) {
      templates.push({ id: 'default', name: 'Default Text Overlay' });
    }

    res.json({ templates });

  } catch (error) {
    logger.error('Templates list error:', error);
    res.status(500).json({ error: 'Failed to list templates' });
  }
});

// List boards
router.post('/boards', async (req, res) => {
  try {
    const { access_token } = req.body;
    if (!access_token) {
      return res.status(400).json({ error: 'access_token required' });
    }

    const boards = await getPinterestBoards(access_token);
    res.json({ boards });

  } catch (error) {
    logger.error('Boards error:', error);
    res.status(500).json({ error: 'Failed to fetch boards', message: error.message });
  }
});

// Generate Pin (template + ImgBB)
router.post('/generate', async (req, res) => {
  try {
    const {
      recipe_title,
      image_url,
      template_id = 'default',
      board_name,
      post_url,
      imgbb_api_key
    } = req.body;

    if (!recipe_title || !image_url || !imgbb_api_key) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    logger.info(`Generating Pinterest pin for: ${recipe_title}`);

    // Download image
    const imageResponse = await axios.get(image_url, {
      responseType: 'arraybuffer',
      timeout: 30000,
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    const imageBuffer = Buffer.from(imageResponse.data, 'binary');

    // Apply template
    const templatedBuffer = await applyTemplate(imageBuffer, template_id, recipe_title);

    // Upload to ImgBB
    const mediaUrl = await uploadToImgBB(
      templatedBuffer,
      imgbb_api_key,
      `pinterest-${recipe_title.toLowerCase().replace(/\s+/g, '-')}`
    );

    // Generate description with hashtags
    const description = `${recipe_title} — Une recette délicieuse et facile à réaliser chez vous. 
Découvrez les ingrédients, les étapes et nos astuces de chef ! 👨‍🍳✨

#recette #cuisine #food #homemade #${recipe_title.toLowerCase().replace(/\s+/g, '')} #foodie #yummy`;

    // Keywords
    const keywords = `recette, cuisine, ${recipe_title.toLowerCase()}, fait maison, food, cooking`;

    res.json({
      title: recipe_title.substring(0, 100),
      media_url: mediaUrl,
      description: description.substring(0, 500),
      keywords: keywords,
      board_name: board_name || 'Recettes',
      post_url: post_url || ''
    });

  } catch (error) {
    logger.error('Pin generation error:', error);
    res.status(500).json({ error: 'Pin generation failed', message: error.message });
  }
});

// Publish Pin to Pinterest
router.post('/publish', async (req, res) => {
  try {
    const {
      title,
      media_url,
      board,
      description,
      link,
      keywords,
      access_token
    } = req.body;

    if (!title || !media_url || !access_token) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Get board ID from name (simplified - in production, cache board list)
    const boards = await getPinterestBoards(access_token);
    const targetBoard = boards.find(b => b.name === board) || boards[0];

    if (!targetBoard) {
      return res.status(400).json({ error: 'Board not found' });
    }

    const result = await publishPin(
      access_token,
      targetBoard.id,
      title,
      description,
      link,
      media_url,
      title
    );

    res.json(result);

  } catch (error) {
    logger.error('Pin publish error:', error);
    res.status(500).json({ error: 'Pin publish failed', message: error.message });
  }
});

module.exports = router;

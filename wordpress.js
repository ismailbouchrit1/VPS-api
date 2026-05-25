/**
 * ============================================================================
 * ROUTE: /api/wordpress
 * ============================================================================
 * Handles WordPress publishing with:
 *  - Image download + WebP conversion (Sharp)
 *  - Media upload to WordPress
 *  - WPRM recipe creation
 *  - SEO injection (Yoast / RankMath)
 *  - Internal linking (6 related by title similarity)
 *  - External linking (from provided Google Sheet)
 *  - Article assembly with evenly distributed images
 * ============================================================================
 */

const express = require('express');
const router = express.Router();
const axios = require('axios');
const sharp = require('sharp');
const FormData = require('form-data');
const stringSimilarity = require('string-similarity');
const { logger } = require('../server');

// ============================================
// UTILITAIRES
// ============================================

async function downloadImage(url) {
  const response = await axios({
    method: 'get',
    url: url,
    responseType: 'arraybuffer',
    timeout: 30000,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    }
  });
  return Buffer.from(response.data, 'binary');
}

async function convertToWebP(buffer, quality = 80) {
  return sharp(buffer)
    .webp({ quality, effort: 4 })
    .toBuffer();
}

function getWpAuth(wpBaseUrl, appPassword) {
  return 'Basic ' + Buffer.from(`admin:${appPassword}`).toString('base64');
}

async function wpRequest(method, url, auth, data = null, headers = {}) {
  try {
    const config = {
      method,
      url,
      headers: {
        'Authorization': auth,
        ...headers
      },
      timeout: 60000
    };
    if (data) {
      if (data instanceof FormData) {
        config.headers = { ...config.headers, ...data.getHeaders() };
        config.data = data;
      } else {
        config.headers['Content-Type'] = 'application/json';
        config.data = data;
      }
    }
    return await axios(config);
  } catch (error) {
    logger.error(`WP Request failed: ${url}`, error.response?.data || error.message);
    throw error;
  }
}

// ============================================
// INTERNAL LINKING: Similarity by title
// ============================================

function findRelatedRecipes(currentTitle, publishedRecipes, count = 6) {
  if (!publishedRecipes || publishedRecipes.length === 0) return [];

  const titles = publishedRecipes.map(r => r.title);
  const matches = stringSimilarity.findBestMatches(currentTitle, titles);

  // Sort by rating descending, take top 'count'
  const sorted = matches
    .sort((a, b) => b.rating - a.rating)
    .slice(0, count);

  return sorted.map(m => ({
    title: m.target,
    url: publishedRecipes.find(r => r.title === m.target)?.url || '#',
    similarity: m.rating
  }));
}

// ============================================
// EXTERNAL LINKING: From Google Sheet
// ============================================

async function getExternalLinks(sheetUrl, sheetTab, recipeTitle, count = 3) {
  if (!sheetUrl) return [];

  try {
    // Extract sheet ID from URL
    const match = sheetUrl.match(/\/d\/([a-zA-Z0-9-_]+)/);
    if (!match) return [];
    const sheetId = match[1];

    // Use Google Sheets API (requires service account or public sheet)
    // For now, simplified approach: fetch via published CSV if available
    const csvUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheetTab)}`;

    const response = await axios.get(csvUrl, { timeout: 15000 });
    const lines = response.data.split('\n').filter(l => l.trim());

    // Parse CSV: expect columns Title, URL, Category
    const links = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map(c => c.replace(/^"|"$/g, '').trim());
      if (cols[0] && cols[1]) {
        links.push({ title: cols[0], url: cols[1], category: cols[2] || '' });
      }
    }

    // Find most similar by title
    const titles = links.map(l => l.title);
    const matches = stringSimilarity.findBestMatches(recipeTitle, titles);
    const topMatches = matches.sort((a, b) => b.rating - a.rating).slice(0, count);

    return topMatches.map(m => ({
      title: m.target,
      url: links.find(l => l.title === m.target)?.url || '#'
    }));

  } catch (error) {
    logger.warn('Failed to fetch external links:', error.message);
    return [];
  }
}

// ============================================
// ARTICLE ASSEMBLY: Distribute images evenly
// ============================================

function buildArticleHtml(contentHtml, images, internalLinks, externalLinks) {
  // Parse content to find insertion points
  // Strategy: insert images at ~20%, 40%, 60%, 80%, 95% of content length
  const tempDiv = contentHtml; // We'll work with string manipulation

  const imageCount = images.filter(img => !img.featured).length;
  if (imageCount === 0) return contentHtml;

  // Split content by major sections (h2 tags)
  const sections = tempDiv.split(/(<h2>.*?<\/h2>)/g);
  const nonFeaturedImages = images.filter(img => !img.featured);

  let imageIndex = 0;
  const totalSections = sections.length;
  const step = totalSections / (imageCount + 1);

  let result = '';
  sections.forEach((section, idx) => {
    result += section;

    // Insert image after certain sections
    const insertIndex = Math.floor((imageIndex + 1) * step);
    if (idx === insertIndex && imageIndex < nonFeaturedImages.length) {
      const img = nonFeaturedImages[imageIndex];
      result += `\n<figure class="wp-block-image size-large">\n`;
      result += `  <img src="${img.wp_url}" alt="${img.alt}" loading="lazy" width="800" height="600"/>\n`;
      result += `  <figcaption>${img.alt}</figcaption>\n`;
      result += `</figure>\n`;
      imageIndex++;
    }
  });

  // Add internal links section
  if (internalLinks.length > 0) {
    result += `\n<h3>Vous aimerez aussi</h3>\n<ul class="related-recipes">\n`;
    internalLinks.forEach(link => {
      result += `  <li><a href="${link.url}">${link.title}</a></li>\n`;
    });
    result += `</ul>\n`;
  }

  // Add external links section
  if (externalLinks.length > 0) {
    result += `\n<h3>Pour aller plus loin</h3>\n<ul class="external-links">\n`;
    externalLinks.forEach(link => {
      result += `  <li><a href="${link.url}" target="_blank" rel="nofollow noopener">${link.title}</a></li>\n`;
    });
    result += `</ul>\n`;
  }

  return result;
}

// ============================================
// WPRM INTEGRATION
// ============================================

async function createWprmRecipe(wpBaseUrl, auth, postId, wprmData, featuredImageId) {
  try {
    // WPRM uses custom post type 'wprm_recipe'
    // We create the recipe and link it to the post
    const recipePayload = {
      title: wprmData.title || 'Recipe',
      status: 'publish',
      wprm: {
        name: wprmData.name || wprmData.title,
        summary: wprmData.summary || '',
        author_name: wprmData.author || '',
        prep_time: wprmData.prep_time || '',
        cook_time: wprmData.cook_time || '',
        total_time: wprmData.total_time || '',
        servings: wprmData.servings || 4,
        servings_unit: 'personnes',
        ingredients: wprmData.ingredients || [],
        instructions: (wprmData.instructions || []).map((inst, idx) => ({
          text: inst.text,
          image: inst.image || ''
        })),
        nutrition: wprmData.nutrition || {},
        image_id: featuredImageId,
        type: 'food'
      }
    };

    // Try WPRM REST API first
    const wprmResponse = await wpRequest(
      'POST',
      `${wpBaseUrl}/wp-json/wp/v2/wprm_recipe`,
      auth,
      recipePayload
    );

    return wprmResponse.data.id;

  } catch (error) {
    logger.warn('WPRM API failed, trying meta injection:', error.message);

    // Fallback: inject WPRM data as post meta
    await wpRequest(
      'POST',
      `${wpBaseUrl}/wp-json/wp/v2/posts/${postId}`,
      auth,
      {
        meta: {
          wprm_recipe: JSON.stringify(wprmData)
        }
      }
    );

    return null;
  }
}

// ============================================
// SEO INJECTION
// ============================================

async function injectSEO(wpBaseUrl, auth, postId, recipeTitle, seoPlugin, contentHtml) {
  const focusKeyphrase = recipeTitle.toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .trim()
    .substring(0, 60);

  // Extract first 150 chars for meta description
  const cleanText = contentHtml.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const metaDesc = cleanText.substring(0, 150) + (cleanText.length > 150 ? '...' : '');

  const seoData = {
    yoast: {
      yoast_wpseo_focuskw: focusKeyphrase,
      yoast_wpseo_metadesc: metaDesc,
      yoast_wpseo_title: `${recipeTitle} | Blog Culinaire`,
      yoast_wpseo_schema_type: 'Recipe'
    },
    rankmath: {
      rank_math_title: `${recipeTitle} | Blog Culinaire`,
      rank_math_description: metaDesc,
      rank_math_focus_keyword: focusKeyphrase,
      rank_math_schema_type: 'Recipe'
    }
  };

  const meta = seoData[seoPlugin] || seoData.yoast;

  try {
    await wpRequest(
      'POST',
      `${wpBaseUrl}/wp-json/wp/v2/posts/${postId}`,
      auth,
      { meta }
    );
    logger.info(`SEO injected for post ${postId} using ${seoPlugin}`);
  } catch (error) {
    logger.warn('SEO injection failed:', error.message);
  }
}

// ============================================
// MAIN: PUBLISH ENDPOINT
// ============================================

router.post('/publish', async (req, res) => {
  try {
    const {
      recipe_title,
      slug,
      content_html,
      wprm_data,
      images,
      seo_plugin = 'yoast',
      publish_date,
      author_id = 1,
      wp_base_url,
      wp_app_password,
      external_links_sheet_url,
      external_links_sheet_tab,
      main_sheet_data // Array of {title, url} for internal linking
    } = req.body;

    if (!recipe_title || !wp_base_url || !wp_app_password) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    logger.info(`Publishing: ${recipe_title}`);

    const auth = getWpAuth(wp_base_url, wp_app_password);
    const wpUrl = wp_base_url.replace(/\/$/, '');

    // --- Step 1: Download & convert images ---
    const processedImages = [];
    for (const img of images) {
      try {
        logger.info(`Processing image: ${img.filename}`);
        const buffer = await downloadImage(img.url);
        const webpBuffer = await convertToWebP(buffer, 85);

        processedImages.push({
          ...img,
          buffer: webpBuffer,
          mimeType: 'image/webp'
        });
      } catch (e) {
        logger.warn(`Failed to process image ${img.url}:`, e.message);
      }
    }

    // --- Step 2: Upload images to WordPress ---
    const uploadedImages = [];
    let featuredImageId = null;

    for (const img of processedImages) {
      try {
        const form = new FormData();
        form.append('file', img.buffer, {
          filename: img.filename,
          contentType: img.mimeType
        });
        form.append('alt_text', img.alt);

        const uploadRes = await wpRequest(
          'POST',
          `${wpUrl}/wp-json/wp/v2/media`,
          auth,
          form
        );

        const wpImage = {
          ...img,
          wp_id: uploadRes.data.id,
          wp_url: uploadRes.data.source_url
        };
        uploadedImages.push(wpImage);

        if (img.featured) {
          featuredImageId = uploadRes.data.id;
        }

        logger.info(`Image uploaded: ${img.filename} -> ID ${uploadRes.data.id}`);
      } catch (e) {
        logger.error(`Upload failed for ${img.filename}:`, e.message);
      }
    }

    // --- Step 3: Find related recipes (internal links) ---
    const internalLinks = findRelatedRecipes(recipe_title, main_sheet_data || [], 6);
    logger.info(`Found ${internalLinks.length} internal links`);

    // --- Step 4: Find external links ---
    const externalLinks = await getExternalLinks(
      external_links_sheet_url,
      external_links_sheet_tab,
      recipe_title,
      3
    );
    logger.info(`Found ${externalLinks.length} external links`);

    // --- Step 5: Build final article HTML ---
    const finalContent = buildArticleHtml(content_html, uploadedImages, internalLinks, externalLinks);

    // --- Step 6: Create WordPress post ---
    const postPayload = {
      title: recipe_title,
      slug: slug,
      content: finalContent,
      status: publish_date ? 'future' : 'publish',
      date: publish_date || undefined,
      author: author_id,
      featured_media: featuredImageId,
      categories: [], // Could be mapped from config
      tags: [],
      format: 'standard'
    };

    const postRes = await wpRequest(
      'POST',
      `${wpUrl}/wp-json/wp/v2/posts`,
      auth,
      postPayload
    );

    const postId = postRes.data.id;
    const postUrl = postRes.data.link;
    const postStatus = postRes.data.status;

    logger.info(`Post created: ${postUrl} (ID: ${postId})`);

    // --- Step 7: Create WPRM recipe ---
    const wprmId = await createWprmRecipe(wpUrl, auth, postId, {
      ...wprm_data,
      title: recipe_title,
      name: recipe_title
    }, featuredImageId);

    // --- Step 8: Append WPRM shortcode to post ---
    if (wprmId) {
      const updatedContent = finalContent + `\n\n[wprm-recipe id="${wprmId}"]`;
      await wpRequest(
        'POST',
        `${wpUrl}/wp-json/wp/v2/posts/${postId}`,
        auth,
        { content: updatedContent }
      );
      logger.info(`WPRM recipe linked: ${wprmId}`);
    }

    // --- Step 9: Inject SEO ---
    await injectSEO(wpUrl, auth, postId, recipe_title, seo_plugin, content_html);

    // --- Step 10: Get author name ---
    let authorName = 'Unknown';
    try {
      const authorRes = await wpRequest(
        'GET',
        `${wpUrl}/wp-json/wp/v2/users/${author_id}`,
        auth
      );
      authorName = authorRes.data.name;
    } catch (e) {
      logger.warn('Could not fetch author name');
    }

    res.json({
      post_id: postId,
      post_url: postUrl,
      status: postStatus,
      author: authorName,
      wprm_recipe_id: wprmId,
      internal_links: internalLinks.map(l => l.url),
      external_links: externalLinks.map(l => l.url),
      images_uploaded: uploadedImages.length
    });

  } catch (error) {
    logger.error('WordPress publish error:', error);
    res.status(500).json({
      error: 'Publishing failed',
      message: error.message
    });
  }
});

// ============================================
// STATUS CHECK
// ============================================

router.post('/status', async (req, res) => {
  try {
    const { slug, wp_base_url, wp_app_password } = req.body;
    const auth = getWpAuth(wp_base_url, wp_app_password);
    const wpUrl = wp_base_url.replace(/\/$/, '');

    const response = await wpRequest(
      'GET',
      `${wpUrl}/wp-json/wp/v2/posts?slug=${slug}&_embed=author`,
      auth
    );

    if (response.data.length === 0) {
      return res.status(404).json({ error: 'Post not found' });
    }

    const post = response.data[0];
    res.json({
      post_id: post.id,
      status: post.status,
      date: post.date,
      modified: post.modified,
      author_name: post._embedded?.author?.[0]?.name || 'Unknown'
    });

  } catch (error) {
    logger.error('Status check error:', error);
    res.status(500).json({ error: 'Status check failed', message: error.message });
  }
});

module.exports = router;

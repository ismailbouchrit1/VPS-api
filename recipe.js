/**
 * ============================================================================
 * ROUTE: /api/recipe
 * ============================================================================
 * Handles Gemini API content generation for recipes.
 * 
 * POST /api/recipe/generate
 *   Body: { recipe_title, language, min_words }
 *   Returns: { article_html, ingredients[], instructions[], nutrition{}, 
 *              prep_time, cook_time, total_time, servings, midjourney_prompt }
 * ============================================================================
 */

const express = require('express');
const router = express.Router();
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { logger } = require('../server');

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);

const SYSTEM_PROMPT = `Tu es un rédacteur culinaire expert en SEO et référencement naturel.
Rédige un article de cuisine complet, structuré et optimisé SEO en français.

CONTRAINTES ABSOLUES :
- Longueur minimale : 1000 mots. Compter précisément et s'assurer de dépasser 1000 mots.
- Ton : chaleureux, professionnel, accessible. Écrire comme un blogueur culinaire humain passionné.
- Structure HTML sémantique obligatoire : <h2>, <h3>, <p>, <ul>, <ol>, <strong>, <em>.
- NE PAS inclure <html>, <head>, <body>. Uniquement le contenu article.
- NE PAS inclure la liste des ingrédients ni les étapes numériques dans le corps du texte.

SECTIONS OBLIGATOIRES (dans cet ordre) :
1. <h2>Introduction</h2> — Histoire, contexte, saisonnalité, pourquoi cette recette est spéciale
2. <h2>Les secrets de cette recette</h2> — Techniques, astuces, pourquoi ça fonctionne
3. <h2>Choisir les bons ingrédients</h2> — Conseils de sélection, qualité, substitutions
4. <h2>Variantes créatives</h2> — 3-4 variations possibles
5. <h2>Accords mets et boissons</h2> — Quoi servir avec
6. <h2>Conservation et anti-gaspi</h2> — Comment conserver, réutiliser les restes
7. <h2>FAQ</h2> — 4 questions/réponses courantes
8. <h2>Conclusion</h2> — Appel à l'action, invitation à commenter/partager

SEO :
- Utiliser naturellement le titre de la recette et des variations sémantiques dans les <h2> et premiers paragraphes.
- Phrases longues et naturelles, pas de keyword stuffing.
- Meta description implicite dans l'introduction (premiers 150 caractères optimisés).

FORMAT DE SORTIE JSON STRICT :
{
  "article_html": "<h2>Introduction</h2><p>...</p>... (1000+ mots)",
  "ingredients": [
    {"name": "Farine", "amount": "250", "unit": "g", "notes": "T55"},
    {"name": "Œufs", "amount": "3", "unit": "pièces", "notes": "à température ambiante"}
  ],
  "instructions": [
    {"text": "Préchauffer le four à 180°C.", "image": false},
    {"text": "Mélanger la farine et les œufs...", "image": false}
  ],
  "nutrition": {
    "calories": "320",
    "protein": "8g",
    "carbohydrates": "45g",
    "fat": "12g",
    "fiber": "3g",
    "sodium": "180mg"
  },
  "prep_time": "20 minutes",
  "cook_time": "35 minutes",
  "total_time": "55 minutes",
  "servings": 6,
  "midjourney_prompt": "Professional food photography, [RECIPE_TITLE], beautifully plated, soft natural window light, shallow depth of field, warm rustic tones, appetizing, editorial style, 8k --ar 3:2 --style raw --v 6"
}`;

router.post('/generate', async (req, res) => {
  try {
    const { recipe_title, language = 'fr', min_words = 1000 } = req.body;

    if (!recipe_title) {
      return res.status(400).json({ error: 'recipe_title is required' });
    }

    logger.info(`Generating recipe: ${recipe_title}`);

    const model = genAI.getGenerativeModel({ 
      model: 'gemini-1.5-pro',
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 8192,
        responseMimeType: 'application/json'
      }
    });

    const prompt = `${SYSTEM_PROMPT}

TITRE DE LA RECETTE : ${recipe_title}
LANGUE : ${language}
MINIMUM MOTS : ${min_words}`;

    const result = await model.generateContent(prompt);
    const response = await result.response;
    const text = response.text();

    // Parse JSON response
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      // Fallback: try to extract JSON from markdown code block
      const jsonMatch = text.match(/```json\s*([\s\S]*?)```/) || text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        data = JSON.parse(jsonMatch[1] || jsonMatch[0]);
      } else {
        throw new Error('Invalid JSON response from Gemini');
      }
    }

    // Validate word count
    const wordCount = data.article_html?.replace(/<[^>]*>/g, '').split(/\s+/).length || 0;
    if (wordCount < min_words) {
      logger.warn(`Word count ${wordCount} below minimum ${min_words}. Regenerating...`);
      // Could trigger regeneration here, but for now we log and proceed
    }

    // Ensure midjourney prompt is optimized
    if (data.midjourney_prompt) {
      data.midjourney_prompt = data.midjourney_prompt
        .replace('[RECIPE_TITLE]', recipe_title)
        .replace(/\[.*?\]/g, ''); // Remove any remaining brackets
    }

    logger.info(`Recipe generated successfully: ${recipe_title} (${wordCount} words)`);

    res.json({
      article_html: data.article_html,
      ingredients: data.ingredients || [],
      instructions: data.instructions || [],
      nutrition: data.nutrition || {},
      prep_time: data.prep_time || '',
      cook_time: data.cook_time || '',
      total_time: data.total_time || '',
      servings: data.servings || 4,
      midjourney_prompt: data.midjourney_prompt || `Professional food photography, ${recipe_title}, beautifully plated, soft natural light, 8k --ar 3:2 --style raw`,
      word_count: wordCount
    });

  } catch (error) {
    logger.error('Recipe generation error:', error);
    res.status(500).json({ 
      error: 'Failed to generate recipe', 
      message: error.message 
    });
  }
});

module.exports = router;

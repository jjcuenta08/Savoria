import { GoogleGenAI, Type } from "@google/genai";
import { Recipe, UserPreferences } from "../types";

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";

function getAI(): GoogleGenAI | null {
  if (!GEMINI_API_KEY) return null;
  return new GoogleGenAI({ apiKey: GEMINI_API_KEY });
}

export async function generateRecipeImage(prompt: string): Promise<string> {
  const ai = getAI();
  if (!ai) {
    console.error("GEMINI_API_KEY is missing. Please set it in your environment.");
    return `https://loremflickr.com/800/600/${encodeURIComponent(prompt.toLowerCase().replace(/recipe/g, '').trim())}/all`;
  }
  try {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash-image',
      contents: {
        parts: [
          {
            text: `A high-quality, professional food photography shot of ${prompt}. Beautiful lighting, plated elegantly on a neutral background.`,
          },
        ],
      },
      config: {
        imageConfig: {
          aspectRatio: "4:3",
        },
      },
    });

    // Check for image parts in the response
    for (const part of response.candidates?.[0]?.content?.parts || []) {
      if (part.inlineData) {
        return `data:image/png;base64,${part.inlineData.data}`;
      }
    }

    // Fallback if no image data in response
    return `https://loremflickr.com/800/600/${encodeURIComponent(prompt.toLowerCase().replace(/recipe/g, '').trim())}/all`;
  } catch (error: any) {
    console.error("Error generating AI image:", error);
    const searchTerms = encodeURIComponent(prompt.toLowerCase().replace(/recipe/g, '').trim());
    return `https://loremflickr.com/800/600/${searchTerms}/all`;
  }
}

export async function generateRecipes(preferences: UserPreferences): Promise<Recipe[]> {
  const ai = getAI();
  if (!ai) {
    console.error("GEMINI_API_KEY is missing. Cannot generate recipes.");
    return [];
  }
  const prompt = `Generate 6 unique recipe recommendations for a user with the following preferences:
    Diet: ${preferences.diet}
    Allergies: ${preferences.allergies.join(", ") || "None"}
    Budget: ${preferences.budget} (Currency: PHP)
    Price Ranges for Budget Levels:
    - Budget: 50 to 80 PHP
    - Moderate: 100 to 130 PHP
    - Premium: 250 to 350 PHP
    
    Favorite Cuisines: ${preferences.cuisines.join(", ") || "Any"}
    
    Ensure the recipes are diverse and fit the budget level. 
    IMPORTANT: 
    1. Provide very descriptive and specific titles for the recipes.
    2. Include an "estimatedCost" field which is a numeric value in Philippine Pesos (PHP) representing the cost to make the dish. Ensure it falls within the specified range for the user's budget level.
    3. Include the diet type ("${preferences.diet}") in the "tags" array for every recipe.
    4. The title will be used as a seed for the image generator.
    5. Provide detailed, step-by-step instructions (at least 6-8 steps) that are easy to follow. Each step should be clear and descriptive.`;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              title: { type: Type.STRING },
              description: { type: Type.STRING },
              prepTime: { type: Type.STRING },
              calories: { type: Type.NUMBER },
              budget: { type: Type.STRING },
              estimatedCost: { type: Type.NUMBER },
              difficulty: { type: Type.STRING },
              ingredients: { type: Type.ARRAY, items: { type: Type.STRING } },
              instructions: { type: Type.ARRAY, items: { type: Type.STRING } },
              nutrients: {
                type: Type.OBJECT,
                properties: {
                  protein: { type: Type.STRING },
                  carbs: { type: Type.STRING },
                  fat: { type: Type.STRING }
                }
              },
              tags: { type: Type.ARRAY, items: { type: Type.STRING } }
            },
            required: ["id", "title", "description", "prepTime", "calories", "budget", "estimatedCost", "difficulty", "ingredients", "instructions", "nutrients", "tags"]
          }
        }
      }
    });

    const text = response.text || "[]";
    let recipes: Recipe[] = [];
    try {
      recipes = JSON.parse(text) as Recipe[];
    } catch (parseError) {
      console.error("Error parsing AI response:", parseError, text);
      return [];
    }
    
    // Ensure numeric fields are valid and instructions exist
    recipes = recipes.map(r => ({
      ...r,
      calories: Number(r.calories) || 0,
      estimatedCost: Number(r.estimatedCost) || 0,
      instructions: Array.isArray(r.instructions) ? r.instructions : [],
      ingredients: Array.isArray(r.ingredients) ? r.ingredients : [],
      tags: Array.isArray(r.tags) ? r.tags : [],
      nutrients: r.nutrients || { protein: '0g', carbs: '0g', fat: '0g' }
    }));
    
    // Parallelize image generation for speed, with a small staggered delay to respect rate limits
    const recipesWithImages = await Promise.all(recipes.map(async (recipe, index) => {
      // Reduced staggered delay (100ms) to make it even faster while still avoiding burst limits
      await new Promise(resolve => setTimeout(resolve, index * 100));
      const imageUrl = await generateRecipeImage(recipe.title);
      return {
        ...recipe,
        image: imageUrl
      };
    }));

    return recipesWithImages;
  } catch (error) {
    console.error("Error generating recipes:", error);
    return [];
  }
}

/**
 * Data copied verbatim from the legacy Express seeders (extracted by script, NOT retyped):
 *  - backend/src/controllers/recipeController.js  (seedRecipes: 18 recipes, 119 ingredient lines)
 *  - backend/src/controllers/ingredientController.js (seedIngredients: 45 store ingredients)
 * Used by coverage.test.ts to prove the food knowledge base covers the data the app really ships with.
 */
export interface SeedRecipe {
  title: string;
  servings: number;
  ingredients: { name: string; quantity: string }[];
}

export const SEED_RECIPES: SeedRecipe[] = [
  {
    "title": "Classic Pancakes",
    "servings": 4,
    "ingredients": [
      {
        "name": "All-purpose flour",
        "quantity": "2 cups"
      },
      {
        "name": "Milk",
        "quantity": "1.5 cups"
      },
      {
        "name": "Eggs",
        "quantity": "2 large"
      },
      {
        "name": "Sugar",
        "quantity": "3 tbsp"
      },
      {
        "name": "Baking powder",
        "quantity": "2 tsp"
      },
      {
        "name": "Butter",
        "quantity": "4 tbsp melted"
      }
    ]
  },
  {
    "title": "Avocado Toast with Poached Egg",
    "servings": 2,
    "ingredients": [
      {
        "name": "Sourdough bread",
        "quantity": "2 slices"
      },
      {
        "name": "Ripe avocado",
        "quantity": "1 large"
      },
      {
        "name": "Eggs",
        "quantity": "2"
      },
      {
        "name": "Lemon juice",
        "quantity": "1 tsp"
      },
      {
        "name": "Red pepper flakes",
        "quantity": "1/4 tsp"
      },
      {
        "name": "Salt and pepper",
        "quantity": "to taste"
      }
    ]
  },
  {
    "title": "Grilled Chicken Caesar Salad",
    "servings": 4,
    "ingredients": [
      {
        "name": "Chicken breast",
        "quantity": "2 pieces"
      },
      {
        "name": "Romaine lettuce",
        "quantity": "1 large head"
      },
      {
        "name": "Parmesan cheese",
        "quantity": "1/2 cup grated"
      },
      {
        "name": "Caesar dressing",
        "quantity": "1/2 cup"
      },
      {
        "name": "Croutons",
        "quantity": "1 cup"
      },
      {
        "name": "Olive oil",
        "quantity": "2 tbsp"
      }
    ]
  },
  {
    "title": "Vegetable Stir Fry",
    "servings": 4,
    "ingredients": [
      {
        "name": "Broccoli florets",
        "quantity": "2 cups"
      },
      {
        "name": "Bell peppers",
        "quantity": "2 mixed colors"
      },
      {
        "name": "Carrots",
        "quantity": "2 sliced"
      },
      {
        "name": "Soy sauce",
        "quantity": "3 tbsp"
      },
      {
        "name": "Garlic",
        "quantity": "4 cloves minced"
      },
      {
        "name": "Ginger",
        "quantity": "1 tbsp minced"
      },
      {
        "name": "Sesame oil",
        "quantity": "2 tbsp"
      }
    ]
  },
  {
    "title": "Spaghetti Carbonara",
    "servings": 4,
    "ingredients": [
      {
        "name": "Spaghetti",
        "quantity": "400g"
      },
      {
        "name": "Pancetta or bacon",
        "quantity": "200g diced"
      },
      {
        "name": "Eggs",
        "quantity": "4 large"
      },
      {
        "name": "Parmesan cheese",
        "quantity": "1 cup grated"
      },
      {
        "name": "Black pepper",
        "quantity": "2 tsp freshly ground"
      },
      {
        "name": "Garlic",
        "quantity": "2 cloves"
      }
    ]
  },
  {
    "title": "Thai Green Curry",
    "servings": 4,
    "ingredients": [
      {
        "name": "Coconut milk",
        "quantity": "400ml can"
      },
      {
        "name": "Green curry paste",
        "quantity": "3 tbsp"
      },
      {
        "name": "Chicken or tofu",
        "quantity": "500g cubed"
      },
      {
        "name": "Thai basil",
        "quantity": "1 cup leaves"
      },
      {
        "name": "Bamboo shoots",
        "quantity": "1 cup"
      },
      {
        "name": "Fish sauce",
        "quantity": "2 tbsp"
      },
      {
        "name": "Brown sugar",
        "quantity": "1 tbsp"
      }
    ]
  },
  {
    "title": "Berry Smoothie Bowl",
    "servings": 1,
    "ingredients": [
      {
        "name": "Frozen mixed berries",
        "quantity": "2 cups"
      },
      {
        "name": "Banana",
        "quantity": "1 frozen"
      },
      {
        "name": "Greek yogurt",
        "quantity": "1/2 cup"
      },
      {
        "name": "Almond milk",
        "quantity": "1/4 cup"
      },
      {
        "name": "Granola",
        "quantity": "1/4 cup"
      },
      {
        "name": "Chia seeds",
        "quantity": "1 tbsp"
      },
      {
        "name": "Fresh berries",
        "quantity": "for topping"
      }
    ]
  },
  {
    "title": "Beef Tacos",
    "servings": 4,
    "ingredients": [
      {
        "name": "Ground beef",
        "quantity": "500g"
      },
      {
        "name": "Taco shells",
        "quantity": "8 pieces"
      },
      {
        "name": "Taco seasoning",
        "quantity": "2 tbsp"
      },
      {
        "name": "Lettuce",
        "quantity": "1 cup shredded"
      },
      {
        "name": "Tomatoes",
        "quantity": "2 diced"
      },
      {
        "name": "Cheddar cheese",
        "quantity": "1 cup shredded"
      },
      {
        "name": "Sour cream",
        "quantity": "1/2 cup"
      }
    ]
  },
  {
    "title": "Mushroom Risotto",
    "servings": 4,
    "ingredients": [
      {
        "name": "Arborio rice",
        "quantity": "1.5 cups"
      },
      {
        "name": "Mixed mushrooms",
        "quantity": "300g sliced"
      },
      {
        "name": "Vegetable broth",
        "quantity": "4 cups warm"
      },
      {
        "name": "White wine",
        "quantity": "1/2 cup"
      },
      {
        "name": "Parmesan cheese",
        "quantity": "1/2 cup grated"
      },
      {
        "name": "Butter",
        "quantity": "4 tbsp"
      },
      {
        "name": "Shallots",
        "quantity": "2 minced"
      }
    ]
  },
  {
    "title": "Chocolate Lava Cake",
    "servings": 4,
    "ingredients": [
      {
        "name": "Dark chocolate",
        "quantity": "200g"
      },
      {
        "name": "Butter",
        "quantity": "100g"
      },
      {
        "name": "Eggs",
        "quantity": "4"
      },
      {
        "name": "Sugar",
        "quantity": "100g"
      },
      {
        "name": "Flour",
        "quantity": "50g"
      },
      {
        "name": "Vanilla extract",
        "quantity": "1 tsp"
      }
    ]
  },
  {
    "title": "Greek Salad",
    "servings": 4,
    "ingredients": [
      {
        "name": "Cucumbers",
        "quantity": "2 large diced"
      },
      {
        "name": "Tomatoes",
        "quantity": "4 medium diced"
      },
      {
        "name": "Red onion",
        "quantity": "1 sliced"
      },
      {
        "name": "Kalamata olives",
        "quantity": "1/2 cup"
      },
      {
        "name": "Feta cheese",
        "quantity": "200g cubed"
      },
      {
        "name": "Olive oil",
        "quantity": "1/4 cup"
      },
      {
        "name": "Oregano",
        "quantity": "1 tsp dried"
      }
    ]
  },
  {
    "title": "Banana Bread",
    "servings": 8,
    "ingredients": [
      {
        "name": "Ripe bananas",
        "quantity": "3 large mashed"
      },
      {
        "name": "All-purpose flour",
        "quantity": "2 cups"
      },
      {
        "name": "Sugar",
        "quantity": "3/4 cup"
      },
      {
        "name": "Butter",
        "quantity": "1/3 cup melted"
      },
      {
        "name": "Egg",
        "quantity": "1 large"
      },
      {
        "name": "Baking soda",
        "quantity": "1 tsp"
      },
      {
        "name": "Vanilla extract",
        "quantity": "1 tsp"
      }
    ]
  },
  {
    "title": "Chicken Tikka Masala",
    "servings": 4,
    "ingredients": [
      {
        "name": "Chicken thighs",
        "quantity": "600g cubed"
      },
      {
        "name": "Yogurt",
        "quantity": "1 cup"
      },
      {
        "name": "Tomato puree",
        "quantity": "400g"
      },
      {
        "name": "Heavy cream",
        "quantity": "1/2 cup"
      },
      {
        "name": "Garam masala",
        "quantity": "2 tbsp"
      },
      {
        "name": "Garlic",
        "quantity": "4 cloves minced"
      },
      {
        "name": "Ginger",
        "quantity": "2 tbsp minced"
      }
    ]
  },
  {
    "title": "Veggie Buddha Bowl",
    "servings": 2,
    "ingredients": [
      {
        "name": "Quinoa",
        "quantity": "1 cup cooked"
      },
      {
        "name": "Sweet potato",
        "quantity": "1 large cubed"
      },
      {
        "name": "Chickpeas",
        "quantity": "1 can drained"
      },
      {
        "name": "Kale",
        "quantity": "2 cups chopped"
      },
      {
        "name": "Avocado",
        "quantity": "1 sliced"
      },
      {
        "name": "Tahini",
        "quantity": "3 tbsp"
      },
      {
        "name": "Lemon juice",
        "quantity": "2 tbsp"
      }
    ]
  },
  {
    "title": "Mango Lassi",
    "servings": 2,
    "ingredients": [
      {
        "name": "Mango",
        "quantity": "2 cups cubed"
      },
      {
        "name": "Plain yogurt",
        "quantity": "1 cup"
      },
      {
        "name": "Milk",
        "quantity": "1/2 cup"
      },
      {
        "name": "Sugar",
        "quantity": "2 tbsp"
      },
      {
        "name": "Cardamom powder",
        "quantity": "1/4 tsp"
      },
      {
        "name": "Ice cubes",
        "quantity": "1 cup"
      }
    ]
  },
  {
    "title": "Caprese Sandwich",
    "servings": 2,
    "ingredients": [
      {
        "name": "Ciabatta bread",
        "quantity": "1 loaf"
      },
      {
        "name": "Fresh mozzarella",
        "quantity": "200g sliced"
      },
      {
        "name": "Tomatoes",
        "quantity": "2 large sliced"
      },
      {
        "name": "Fresh basil",
        "quantity": "1 bunch"
      },
      {
        "name": "Balsamic glaze",
        "quantity": "2 tbsp"
      },
      {
        "name": "Olive oil",
        "quantity": "2 tbsp"
      }
    ]
  },
  {
    "title": "Shrimp Scampi",
    "servings": 4,
    "ingredients": [
      {
        "name": "Large shrimp",
        "quantity": "500g peeled"
      },
      {
        "name": "Linguine",
        "quantity": "400g"
      },
      {
        "name": "Garlic",
        "quantity": "6 cloves minced"
      },
      {
        "name": "Butter",
        "quantity": "4 tbsp"
      },
      {
        "name": "White wine",
        "quantity": "1/2 cup"
      },
      {
        "name": "Lemon juice",
        "quantity": "3 tbsp"
      },
      {
        "name": "Parsley",
        "quantity": "1/4 cup chopped"
      }
    ]
  },
  {
    "title": "Keto Cauliflower Fried Rice",
    "servings": 4,
    "ingredients": [
      {
        "name": "Cauliflower",
        "quantity": "1 large head"
      },
      {
        "name": "Eggs",
        "quantity": "3 beaten"
      },
      {
        "name": "Peas and carrots",
        "quantity": "1 cup"
      },
      {
        "name": "Green onions",
        "quantity": "4 chopped"
      },
      {
        "name": "Soy sauce",
        "quantity": "3 tbsp"
      },
      {
        "name": "Sesame oil",
        "quantity": "2 tbsp"
      },
      {
        "name": "Garlic",
        "quantity": "3 cloves minced"
      }
    ]
  }
];

/** Names of the store (shopping page) ingredient catalogue. */
export const SEED_STORE_INGREDIENTS: string[] = [
  "Tomatoes",
  "Onions",
  "Spinach",
  "Garlic",
  "Bell Peppers",
  "Carrots",
  "Potatoes",
  "Cucumber",
  "Broccoli",
  "Cauliflower",
  "Avocado",
  "Lemon",
  "Banana",
  "Apple",
  "Orange",
  "Strawberries",
  "Mango",
  "Grapes",
  "Eggs",
  "Milk",
  "Cheese",
  "Butter",
  "Yogurt",
  "Cream",
  "Chicken Breast",
  "Ground Beef",
  "Lamb Chops",
  "Bacon",
  "Pork Tenderloin",
  "Turkey",
  "Salmon",
  "Shrimp",
  "Tuna",
  "Cod Fish",
  "Basmati Rice",
  "Pasta",
  "Quinoa",
  "Oats",
  "Black Pepper",
  "Cumin",
  "Turmeric",
  "Cinnamon",
  "Olive Oil",
  "Honey",
  "Soy Sauce"
];

import type { SeedIngredient } from '../types';

/**
 * Store ingredient catalogue (Shopping page + Cart).
 * Ported verbatim from the old backend/src/controllers/ingredientController.js (seedIngredients).
 *
 * Photos are local files named after the ingredient: `public/images/ingredients/<name-slug>.jpg` (lowercase, hyphens),
 * served as `/images/ingredients/<name-slug>.jpg`. tests/core/ingredient-images.test.ts checks that every entry points at
 * an existing JPEG whose file name matches its ingredient name.
 */
export const ingredientSeedData: SeedIngredient[] = [
  // VEGETABLES (10 items)
  {
    name: "Tomatoes",
    image: {
      url: "/images/ingredients/tomatoes.jpg",
    },
    category: "Vegetables",
    unit: "kg",
    pricePerUnit: 40,
    stock: 100,
    description: "Fresh red tomatoes",
  },
  {
    name: "Onions",
    image: {
      url: "/images/ingredients/onions.jpg",
    },
    category: "Vegetables",
    unit: "kg",
    pricePerUnit: 30,
    stock: 150,
    description: "Fresh onions",
  },
  {
    name: "Spinach",
    image: {
      url: "/images/ingredients/spinach.jpg",
    },
    category: "Vegetables",
    unit: "bunch",
    pricePerUnit: 25,
    stock: 80,
    description: "Fresh green spinach",
  },
  {
    name: "Garlic",
    image: {
      url: "/images/ingredients/garlic.jpg",
    },
    category: "Vegetables",
    unit: "100g",
    pricePerUnit: 45,
    stock: 120,
    description: "Fresh garlic cloves",
  },
  {
    name: "Bell Peppers",
    image: {
      url: "/images/ingredients/bell-peppers.jpg",
    },
    category: "Vegetables",
    unit: "kg",
    pricePerUnit: 80,
    stock: 70,
    description: "Mixed color bell peppers",
  },
  {
    name: "Carrots",
    image: {
      url: "/images/ingredients/carrots.jpg",
    },
    category: "Vegetables",
    unit: "kg",
    pricePerUnit: 35,
    stock: 90,
    description: "Fresh orange carrots",
  },
  {
    name: "Potatoes",
    image: {
      url: "/images/ingredients/potatoes.jpg",
    },
    category: "Vegetables",
    unit: "kg",
    pricePerUnit: 25,
    stock: 200,
    description: "Fresh potatoes",
  },
  {
    name: "Cucumber",
    image: {
      url: "/images/ingredients/cucumber.jpg",
    },
    category: "Vegetables",
    unit: "kg",
    pricePerUnit: 30,
    stock: 85,
    description: "Fresh green cucumber",
  },
  {
    name: "Broccoli",
    image: {
      url: "/images/ingredients/broccoli.jpg",
    },
    category: "Vegetables",
    unit: "kg",
    pricePerUnit: 60,
    stock: 60,
    description: "Fresh broccoli florets",
  },
  {
    name: "Cauliflower",
    image: {
      url: "/images/ingredients/cauliflower.jpg",
    },
    category: "Vegetables",
    unit: "piece",
    pricePerUnit: 40,
    stock: 50,
    description: "Fresh white cauliflower",
  },

  // FRUITS (8 items)
  {
    name: "Avocado",
    image: {
      url: "/images/ingredients/avocado.jpg",
    },
    category: "Fruits",
    unit: "piece",
    pricePerUnit: 120,
    stock: 50,
    description: "Ripe Hass avocado",
  },
  {
    name: "Lemon",
    image: {
      url: "/images/ingredients/lemon.jpg",
    },
    category: "Fruits",
    unit: "kg",
    pricePerUnit: 80,
    stock: 100,
    description: "Fresh yellow lemons",
  },
  {
    name: "Banana",
    image: {
      url: "/images/ingredients/banana.jpg",
    },
    category: "Fruits",
    unit: "dozen",
    pricePerUnit: 50,
    stock: 120,
    description: "Fresh ripe bananas",
  },
  {
    name: "Apple",
    image: {
      url: "/images/ingredients/apple.jpg",
    },
    category: "Fruits",
    unit: "kg",
    pricePerUnit: 150,
    stock: 80,
    description: "Fresh red apples",
  },
  {
    name: "Orange",
    image: {
      url: "/images/ingredients/orange.jpg",
    },
    category: "Fruits",
    unit: "kg",
    pricePerUnit: 70,
    stock: 100,
    description: "Fresh juicy oranges",
  },
  {
    name: "Strawberries",
    image: {
      url: "/images/ingredients/strawberries.jpg",
    },
    category: "Fruits",
    unit: "250g",
    pricePerUnit: 90,
    stock: 60,
    description: "Fresh red strawberries",
  },
  {
    name: "Mango",
    image: {
      url: "/images/ingredients/mango.jpg",
    },
    category: "Fruits",
    unit: "piece",
    pricePerUnit: 60,
    stock: 70,
    description: "Fresh ripe mango",
  },
  {
    name: "Grapes",
    image: {
      url: "/images/ingredients/grapes.jpg",
    },
    category: "Fruits",
    unit: "kg",
    pricePerUnit: 120,
    stock: 50,
    description: "Fresh green grapes",
  },

  // DAIRY (6 items)
  {
    name: "Eggs",
    image: {
      url: "/images/ingredients/eggs.jpg",
    },
    category: "Dairy",
    unit: "dozen",
    pricePerUnit: 80,
    stock: 100,
    description: "Farm fresh eggs",
  },
  {
    name: "Milk",
    image: {
      url: "/images/ingredients/milk.jpg",
    },
    category: "Dairy",
    unit: "liter",
    pricePerUnit: 60,
    stock: 100,
    description: "Fresh whole milk",
  },
  {
    name: "Cheese",
    image: {
      url: "/images/ingredients/cheese.jpg",
    },
    category: "Dairy",
    unit: "200g",
    pricePerUnit: 150,
    stock: 60,
    description: "Cheddar cheese block",
  },
  {
    name: "Butter",
    image: {
      url: "/images/ingredients/butter.jpg",
    },
    category: "Dairy",
    unit: "200g",
    pricePerUnit: 90,
    stock: 80,
    description: "Fresh unsalted butter",
  },
  {
    name: "Yogurt",
    image: {
      url: "/images/ingredients/yogurt.jpg",
    },
    category: "Dairy",
    unit: "500g",
    pricePerUnit: 70,
    stock: 90,
    description: "Greek yogurt",
  },
  {
    name: "Cream",
    image: {
      url: "/images/ingredients/cream.jpg",
    },
    category: "Dairy",
    unit: "200ml",
    pricePerUnit: 60,
    stock: 50,
    description: "Heavy whipping cream",
  },

  // MEAT (6 items)
  {
    name: "Chicken Breast",
    image: {
      url: "/images/ingredients/chicken-breast.jpg",
    },
    category: "Meat",
    unit: "kg",
    pricePerUnit: 280,
    stock: 50,
    description: "Boneless chicken breast",
  },
  {
    name: "Ground Beef",
    image: {
      url: "/images/ingredients/ground-beef.jpg",
    },
    category: "Meat",
    unit: "kg",
    pricePerUnit: 350,
    stock: 40,
    description: "Fresh ground beef",
  },
  {
    name: "Lamb Chops",
    image: {
      url: "/images/ingredients/lamb-chops.jpg",
    },
    category: "Meat",
    unit: "kg",
    pricePerUnit: 650,
    stock: 25,
    description: "Fresh lamb chops",
  },
  {
    name: "Bacon",
    image: {
      url: "/images/ingredients/bacon.jpg",
    },
    category: "Meat",
    unit: "250g",
    pricePerUnit: 180,
    stock: 45,
    description: "Smoked bacon strips",
  },
  {
    name: "Pork Tenderloin",
    image: {
      url: "/images/ingredients/pork-tenderloin.jpg",
    },
    category: "Meat",
    unit: "kg",
    pricePerUnit: 320,
    stock: 35,
    description: "Fresh pork tenderloin",
  },
  {
    name: "Turkey",
    image: {
      url: "/images/ingredients/turkey.jpg",
    },
    category: "Meat",
    unit: "kg",
    pricePerUnit: 300,
    stock: 30,
    description: "Turkey breast slices",
  },

  // SEAFOOD (4 items)
  {
    name: "Salmon",
    image: {
      url: "/images/ingredients/salmon.jpg",
    },
    category: "Seafood",
    unit: "kg",
    pricePerUnit: 800,
    stock: 30,
    description: "Fresh Atlantic salmon",
  },
  {
    name: "Shrimp",
    image: {
      url: "/images/ingredients/shrimp.jpg",
    },
    category: "Seafood",
    unit: "kg",
    pricePerUnit: 600,
    stock: 40,
    description: "Fresh tiger shrimp",
  },
  {
    name: "Tuna",
    image: {
      url: "/images/ingredients/tuna.jpg",
    },
    category: "Seafood",
    unit: "kg",
    pricePerUnit: 750,
    stock: 25,
    description: "Fresh tuna steak",
  },
  {
    name: "Cod Fish",
    image: {
      url: "/images/ingredients/cod-fish.jpg",
    },
    category: "Seafood",
    unit: "kg",
    pricePerUnit: 500,
    stock: 35,
    description: "Fresh cod fillets",
  },

  // GRAINS (4 items)
  {
    name: "Basmati Rice",
    image: {
      url: "/images/ingredients/basmati-rice.jpg",
    },
    category: "Grains",
    unit: "kg",
    pricePerUnit: 120,
    stock: 200,
    description: "Premium basmati rice",
  },
  {
    name: "Pasta",
    image: {
      url: "/images/ingredients/pasta.jpg",
    },
    category: "Grains",
    unit: "500g",
    pricePerUnit: 80,
    stock: 150,
    description: "Italian penne pasta",
  },
  {
    name: "Quinoa",
    image: {
      url: "/images/ingredients/quinoa.jpg",
    },
    category: "Grains",
    unit: "500g",
    pricePerUnit: 200,
    stock: 60,
    description: "Organic white quinoa",
  },
  {
    name: "Oats",
    image: {
      url: "/images/ingredients/oats.jpg",
    },
    category: "Grains",
    unit: "500g",
    pricePerUnit: 60,
    stock: 100,
    description: "Rolled oats",
  },

  // SPICES (4 items)
  {
    name: "Black Pepper",
    image: {
      url: "/images/ingredients/black-pepper.jpg",
    },
    category: "Spices",
    unit: "100g",
    pricePerUnit: 80,
    stock: 100,
    description: "Ground black pepper",
  },
  {
    name: "Cumin",
    image: {
      url: "/images/ingredients/cumin.jpg",
    },
    category: "Spices",
    unit: "100g",
    pricePerUnit: 60,
    stock: 90,
    description: "Ground cumin powder",
  },
  {
    name: "Turmeric",
    image: {
      url: "/images/ingredients/turmeric.jpg",
    },
    category: "Spices",
    unit: "100g",
    pricePerUnit: 50,
    stock: 110,
    description: "Ground turmeric powder",
  },
  {
    name: "Cinnamon",
    image: {
      url: "/images/ingredients/cinnamon.jpg",
    },
    category: "Spices",
    unit: "100g",
    pricePerUnit: 90,
    stock: 80,
    description: "Ground cinnamon powder",
  },

  // OTHER (3 items)
  {
    name: "Olive Oil",
    image: {
      url: "/images/ingredients/olive-oil.jpg",
    },
    category: "Other",
    unit: "liter",
    pricePerUnit: 450,
    stock: 60,
    description: "Extra virgin olive oil",
  },
  {
    name: "Honey",
    image: {
      url: "/images/ingredients/honey.jpg",
    },
    category: "Other",
    unit: "500g",
    pricePerUnit: 250,
    stock: 50,
    description: "Pure organic honey",
  },
  {
    name: "Soy Sauce",
    image: {
      url: "/images/ingredients/soy-sauce.jpg",
    },
    category: "Other",
    unit: "250ml",
    pricePerUnit: 80,
    stock: 70,
    description: "Premium soy sauce",
  },
];

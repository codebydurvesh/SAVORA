/** Sample packaged-food labels for the scanner's "Try a sample" menu and for the demo seed. Pure data. */
export interface SampleLabel {
  id: string;
  title: string;
  text: string;
}

export const SAMPLE_LABELS: SampleLabel[] = [
  {
    id: 'biscuits',
    title: 'Cream biscuits',
    text: 'Ingredients: Refined wheat flour (maida) (58%), sugar, palm oil, invert syrup, milk solids (4%), cocoa powder, raising agents (E500, E503), emulsifier (soy lecithin E322), salt, artificial flavour (vanilla). Allergy advice: Contains wheat, milk and soy. May contain traces of peanuts and tree nuts.',
  },
  {
    id: 'noodles',
    title: 'Instant masala noodles',
    text: 'Ingredients: Noodle cake: wheat flour, palm oil, salt, thickener (E412), acidity regulator (E501). Masala sachet: spices (coriander, turmeric, chilli, cumin), onion powder, garlic powder, hydrolysed vegetable protein (soy), flavour enhancer (E621, E635), sugar, wheat starch, mustard powder, hing, celery seed. Manufactured in a facility that also processes sesame and egg.',
  },
  {
    id: 'chocolate',
    title: 'Hazelnut chocolate bar',
    text: 'Ingredients: Sugar, cocoa butter, whole milk powder, hazelnut paste (13%), cocoa mass, emulsifier (sunflower lecithin), vanilla extract, glazing agent (shellac E904). Contains: milk, hazelnuts. May contain: almonds, gluten.',
  },
];

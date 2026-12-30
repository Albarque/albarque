# Food amounts in Nutrition

What the search box on Today does with text such as “6 dumplings”, “ご飯 150g” or “半个牛油果”. The code is in `src/lib/extensions/nutrition/amount.ts` and `search.ts`. The tests in `amount.test.ts` hold a table of inputs in English, Japanese and Chinese and check every common food. Change the rule, the code and the table together.

A wrong amount is worse than an extra question, because it goes into the averages and the calorie estimate. So Nutrition saves an amount only when the food itself says what it means. Otherwise it asks.

## What an amount means

1. **A weight is a weight.** Grams, kilograms, ounces, pounds, 斤 and 两 work for any food whose own weight is known.
2. **A volume counts as the same number of grams.** One millilitre of a drink or soup weighs about one gram. For a common food that isn't a drink or yoghurt, such as ice cream, it asks. For the user's own foods it trusts the typed volume, because grams is the only amount they can record.
3. **A number with a unit** (“2 slices”, “3 tbsp”, “1杯”) works when the food's portion is measured in that unit, in any of the three languages. “2 servings” means two portions of any common food. The size counts too: a bowl isn't a small bowl. No size word means medium.
4. **A number alone counts pieces.** The portion says how many it holds. “6 pieces” of dumplings weigh 120 g, so one is 20 g and “3 dumplings” is 60 g. “½ fruit” of avocado weighs 75 g, so “1 avocado” is 150 g.
5. **Some portions aren't what people count.** Nobody means ten handfuls by “10 almonds”, and the weight of one almond isn't in the data. Those foods are listed in `ONE` in `typical-foods.ts`, and a number alone asks. “1 handful” still works.
6. **The user's own foods** follow the serving they typed (“1 bowl”, “6 pieces”), then a number in the name (“2 samosas”). A food that began as a common food keeps that food's piece weight. Without any of these, a number asks, because the last logged amount may have been two of them.
7. **A saved meal** can be multiplied, not weighed.

Decimal commas, thousands commas, fractions, full-width digits, Chinese numerals and small English number words are read. “2 x 150 g” is 300 g. Zero, a negative number, a range, two amounts in one text, more than 5 kg, and a count that comes to more than 1,500 kcal all ask.

## When Enter saves

Enter saves a food only when the text names exactly one:

- the full name of the user's own food or saved meal, or that name without the part in brackets
- a common food's name, its name before the comma, or a plain word listed for it in `ALSO` (“egg” is a boiled egg, “rice” is white rice)

Capitals, accents, plurals, word order and kana type don't matter. A name in another language works too, except between Chinese and Japanese, where one character can mean two foods.

The user's own food comes before a common one: after they have logged “Dumplings, pan-fried”, “dumplings” means those. If two of their foods, or two common foods, have the name, nothing is selected. The same goes when one of their foods only contains the words: with “Fried eggs” in their list, “eggs” has to be chosen. The list stays open with a line saying so, and the arrow keys or a click choose. Matches on part of a name are offered the same way. Text inside an English word is never a match, so “tea” doesn't find steamed dumplings.

If nothing matches, Enter opens the form for a new food. A typed weight goes into its amount. A typed count stays in the name, so “2 samosas” is remembered as two.

## When it asks

Nothing is saved. The page says the amount couldn't be worked out for that food and offers:

- a box for the weight, if the food's own weight is known
- the usual portion, with its weight and calories
- the typed number of portions, unless the number clearly counts something smaller
- the form for a new food with the weight filled in, if the food has no weight of its own

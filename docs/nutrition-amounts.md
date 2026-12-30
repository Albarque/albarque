# Food amounts in Nutrition

What the search box on Today does with text such as “6 dumplings”, “ご飯 150g” or “半个牛油果”. The code is in `src/lib/extensions/nutrition/amount.ts` (reading the text) and `search.ts` (finding the food and working out the share). The tests in `amount.test.ts` hold a table of inputs in English, Japanese and Chinese and check every common food. Change the rule, the code and the table together.

A wrong amount is worse than an extra question, because it goes into the averages and the calorie estimate. So Nutrition saves an amount only when the food itself says what it means. Otherwise it asks.

## Reading the text

A number is read whole or not at all. Decimal and thousands commas, fractions, full-width digits, Chinese numerals (一百五十, 三分之一, 半) and English number words (“one and a half”, “a hundred and fifty”) are read. A range, a negative number, zero, two numbers side by side and a number with a part nobody could read make the amount unclear. “2 x 150 g” is 300 g.

Each language has its own units. 斤 and 两 are weights in Chinese; in Japanese 斤 is a loaf. In Chinese and Japanese “2,3” is a range.

A unit without a number means one: “cup of rice”, “large banana”.

## What an amount means

1. **A weight is a weight.** Grams, kilograms, ounces, pounds, 斤 and 两 work for any food whose own weight is known.
2. **A volume counts as the same number of grams** for drinks, soup and yoghurt. For another common food, such as ice cream, it asks. For the user's own foods the typed volume is trusted, because grams is the only amount they can record.
3. **A number with a unit** (“2 slices”, “3 tbsp”, “1杯”) works when the food's portion is measured in that unit, in any of the three languages. “2 servings” means two portions of a common food or a usual food. The size counts too: a bowl isn't a small bowl. No size word means medium.
4. **A number alone counts what the portion counts.** “6 pieces” of dumplings weigh 120 g, so “3 dumplings” is 60 g. “½ fruit” of avocado weighs 75 g, so “1 avocado” is 150 g.
5. **Some portions aren't what people count.** Nobody means ten handfuls by “10 almonds”, and the weight of one almond isn't in the data. Those foods are listed in `ONE` in `typical-foods.ts`, with the weight of one where it is known. The rest ask when they get a number alone. “1 handful” still works.
6. **个 and 個 count whole things**, so they don't stand for a slice, a bowl or a bag.
7. **A number alone above 20 asks.** It was more likely a weight without its unit. So does a count that comes to more than 1,500 kcal, and any amount over 5 kg.

The user's own foods follow the serving they typed, which may say it two ways (“1盒（6个）”). A serving that can't be read asks. If they typed no serving and the food began as a common food, it keeps that food's piece weight. Without either, a number asks, because the last logged amount may have been two of them. If the serving has a size (“1 large bowl”), “1 bowl” means that one.

A number inside the user's own food name is part of the name. “2 samosas” logged once is a food called “2 samosas”, and “4 samosas” asks.

A saved meal can be multiplied, not weighed.

## When Enter saves

Enter saves a food only when the text names exactly one:

- the full name of the user's own food or saved meal, or that name without the part in brackets
- a common food's name, the part before a comma or “with”, either side of a “/”, or a plain word listed for it in `ALSO` (“egg” is a boiled egg, “rice” is white rice)

Capitals, accents, plurals, word order and kana type don't matter. A name in another language works too, except between Chinese and Japanese, where one character can mean two foods. Words in `LEADS_TO` find a food without naming it: “porridge” offers oats, but could also be a cooked bowl, so it has to be chosen.

The user's own food comes before a common one: after they have logged “Dumplings, pan-fried”, “dumplings” means those. If two of their foods, or two common foods, have the name, nothing is selected. The same goes when one of their foods only contains the words: with “Fried eggs” in their list, “eggs” has to be chosen. Chinese and Japanese don't separate words, so there any part of an own food's name counts as containing them.

The list stays open with a line saying so, and the arrow keys or a click choose. Matches on part of a name are offered the same way. Text inside an English word is never a match, so “tea” doesn't find steamed dumplings.

If nothing matches, Enter opens the form for a new food. A single typed weight goes into its amount. A typed count stays in the name, so “2 samosas” is remembered as two.

## When it asks

Nothing is saved. The page says the amount couldn't be worked out for that food and offers:

- a box for the weight, if the food's own weight is known
- the usual portion, with its weight and calories
- two to five portions, if that is what was typed and the number doesn't clearly count something smaller
- the form for a new food with the weight filled in, if the food has no weight of its own

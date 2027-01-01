// Even files are generated ads. Odd files are real serving photographs.
const servings=[
  ['Mysore_Masala_Dosa_and_Chutney.jpg','Mrudit161187'],
  ['Chicken_Biryani_in_plate.jpg','Chinchu.c'],
  ['PizzaMargherita.jpg','SIG SG 510'],
  ['Steamed_momo.jpg','Dhanwanthkurup']
];
function credit(index) {
  const [source,author]=servings[index];
  const [name,terms]=source==='PizzaMargherita.jpg'?['CC0','publicdomain/zero/1.0']:['CC BY-SA 4.0','licenses/by-sa/4.0'];
  return `<a href="https://commons.wikimedia.org/wiki/File:${source}" rel="noopener" target="_blank">${author}</a> · <a href="https://creativecommons.org/${terms}/" rel="noopener" target="_blank">${name}</a>`;
}
export const examples=[
  ['Tiffin No. 47 · Pune','Masala dosa','Missing item','I expected sambar and chutney with the dosa. I got chutney, but there was no sambar in the bag.','We’ve added sambar to the packing checklist.'],
  ['The Copper Spoonful · Lucknow','Biryani with raita','Smaller portion','The ad showed a whole bowl of raita. I got a spoonful on the side of my plate.',''],
  ['Slice Lane 08 · Bengaluru','Pepperoni pizza','Different ingredients','The photo showed pepperoni on every slice. I opened the box and found a plain cheese pizza.','We checked the order and sent a replacement.'],
  ['Hilltop Fold · Delhi','Fried momos','Wrong dish','I picked the fried momos for the crispy outside. The ones I received were steamed.','']
].map(([restaurant,name,category,note,reply],i)=>({
  demo:true,restaurant,name,category,note,reply,findings:[],
  menu:'/feed/'+(i*2)+'.jpg',photo:'/feed/'+(i*2+1)+'.jpg',
  credits:`<details class="credits"><summary>Photo credits</summary>AI-generated menu ad for this fictional report.<br>Serving photo from Wikimedia Commons · ${credit(i)} · Resized for display.</details>`
}));

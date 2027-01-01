export const galleryName = 'Goa';
export const signs=[
  ['thali','Thali menu','A freestanding board with photographs of thalis outside a restaurant'],
  ['shore','Beach café','A snack and fruit menu beside the water'],
  ['music','Food & music','Colourful restaurant and opening posters on a roadside pole'],
  ['street','Local shops','Signs for a guest house and a craft shop on a turquoise wall'],
  ['sugarcane','Juice stall','A sugarcane juice banner above a small shop']
].map(([id,name,alt]) => [id,name,alt,'/goa/'+id+'.png']);

// Isolated practice flow. Food labels are suggestions, never verified claims.
const has=(photo,label)=>photo.items.some(i=>i.label===label);
const peak=(photo,label)=>photo.burger?.[label]?.[0]??0;
const enough=(photo,label,minimum)=>has(photo,label)||peak(photo,label)>=minimum;
const breaded=photo=>peak(photo,'Breaded patty')>.26&&peak(photo,'Breaded patty')-peak(photo,'Grilled patty')>.025;
const grilled=photo=>peak(photo,'Grilled patty')>.23&&peak(photo,'Grilled patty')-peak(photo,'Breaded patty')>.025;
// Pilot thresholds are CLIP similarities, not probabilities.
const minimumPeak={Fries:.25,Bacon:.27,Tomato:.22};
const sides=['Fries','Onion rings','Milkshake','Corn dog','Soft drink'];
export function checklist(photo){
  const entries=['Burger',...sides,'Cheese','Bacon','Lettuce','Tomato','Mushrooms'];
  return entries.filter(label=>enough(photo,label,minimumPeak[label]??.23));
}
export function compareBurger(proposed,delivered){
  const before=checklist(proposed),after=checklist(delivered);
  const flags=[];
  if(!before.includes('Burger')||!after.includes('Burger')){
    return [{label:'Dish unclear',detail:'Use a photo that clearly shows the burger.'}];
  }
  for(const label of ['Fries','Onion rings','Milkshake']){
    if(!before.includes(label)||after.includes(label))continue;
    flags.push({label,detail:label==='Milkshake'&&after.includes('Soft drink')
      ?'The diner’s photo looks more like a soft drink.':'Visible in the ad. Hard to find in the delivery photo.'});
  }
  if((breaded(proposed)&&grilled(delivered))||(grilled(proposed)&&breaded(delivered))){
    flags.push({label:'Patty looks different',detail:breaded(proposed)?
      'The new photo shows a crispy coating. The delivered patty looks grilled.':
      'The new patty looks grilled. The delivered one looks breaded.'});
  }
  return flags;
}
export function startOrder(ad,meal){
  return {stage:'draft',ad,meal,unchecked:[],report:null,attempts:[],current:null};
}
export function advance(s,action,value){
  const at=stage=>{if(s.stage!==stage)throw Error('This step is no longer active.')};
  switch(action){
    case 'toggle':
      at('draft');
      if(!checklist(s.ad).includes(value))throw Error('Unknown item.');
      return {...s,unchecked:s.unchecked.includes(value)?s.unchecked.filter(i=>i!==value):[...s.unchecked,value]};
    case 'publish':
      at('draft');
      if(s.unchecked.length)throw Error('Choose a photo showing only the items you serve.');
      return {...s,stage:'delivered',current:s.ad};
    case 'report':{
      at('delivered');
      const note=value.note.trim();
      if(!note)throw Error('Describe the issue.');
      return {...s,stage:'sent',report:{note,permission:value.permission===true,flags:compareBurger(s.ad,s.meal)}};
    }
    case 'open':
      at('sent');
      return {...s,stage:'review'};
    case 'request':
      at('review');
      if(s.report.permission)throw Error('Permission already granted.');
      return {...s,stage:'permission'};
    case 'respond':
      at('permission');
      return {...s,stage:'review',report:{...s.report,permission:value===true}};
    case 'check':{
      at('review');
      if(value.hash===s.ad.hash)throw Error('That’s the reported ad. Choose a new photo.');
      if(value.hash===s.meal.hash&&!s.report.permission)throw Error('The diner hasn’t allowed use of this photo.');
      const flags=compareBurger(value,s.meal);
      return {...s,attempts:[...s.attempts,{photo:value,flags}]};
    }
    case 'approve':{
      at('review');
      const candidate=s.attempts.at(-1);
      if(value==='diner'&&!s.report.permission)throw Error('Diner permission is required.');
      if(value!=='diner'&&(value!=='kitchen'||!candidate||candidate.flags.length))throw Error('The replacement still needs review.');
      return {...s,stage:'updated',current:value==='diner'?s.meal:candidate.photo,source:value};
    }
    default:throw Error('Unknown action.');
  }
}

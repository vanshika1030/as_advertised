export const angles = ['Top view','Side view','Close-up'];
export const categories = ['Missing item','Smaller portion','Different ingredients','Misleading photo','Wrong dish','Other'];
export function reviewItems(items,answers={}){
  return items.map(item=>{
    const answer=answers?.[item.label];
    if(!['included','excluded','misread'].includes(answer))throw Error('Review each suggestion under “What comes with the order?”');
    return {...item,answer};
  });
}
export function itemWarning(item){
  if(!item.answer)return 'Review suggestion';
  if(item.answer==='excluded')return 'Not served · change photo';
  if(item.answer==='misread')return 'Disputed suggestion';
  if(!item.seen?.length)return 'Not spotted in serving';
  return '';
}
export function gramClaim(...texts){
  const amounts=new Set();
  for(const raw of texts){
    const text=String(raw??'').normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g,'')
      .replace(/[०-९]/g,c=>String(c.charCodeAt(0)-2406));
    for(const match of text.matchAll(/(\d+(?:[.,]\d+)?)\s*[-–]?\s*(kilograms?|kgs?|gms?|grams?|g|ग्राम|किलो)(?![a-z])/gi)){
      const kilo=/^(k|क)/i.test(match[2]);
      const value=match[1];
      const number=!kilo&&/^\d{1,3},\d{3}$/.test(value)?value.replace(',',''):value.replace(',','.');
      const grams=Number(number)*(kilo?1000:1);
      if(grams<1||grams>30000||Math.abs(grams-Math.round(grams))>.00001)throw Error('Use one serving size in whole grams, up to 30 kg.');
      amounts.add(Math.round(grams));
    }
  }
  if(amounts.size>1)throw Error('Different weights found. Use a single serving weight for this listing.');
  return [...amounts][0]??null;
}
export function weightTarget(name,description,printed,previous){
  return gramClaim(name,description,printed==null?'':printed+' g',previous?.unit==='g'?previous.promised+' g':'');
}
export function validateOffer(name,description,p,printed=null,previous=null) {
  if(!['g','pieces'].includes(p.unit))throw Error('Choose how to measure the serving.');
  const target=weightTarget(name,description,printed,previous);
  if(target!==null && p.unit!=='g')throw Error('This listing promises '+target+' g. Use scale photos to check it.');
  if(target!==null && p.promised!=null && p.promised!==target)throw Error('The advertised weight is '+target+' g. Check the listing before continuing.');
  if(p.unit==='g'&&p.promised==null)return target;
  if(!Number.isSafeInteger(p.promised)||p.promised<1||p.promised>(p.unit==='g'?30000:100))throw Error('Choose a valid serving size.');
  return p.promised;
}
export function measuredPortion(target,empty,full){
  const p={unit:'g',promised:target??(full-empty),empty,full,fromScale:target==null};
  portion(p);
  return p;
}
export function portion(p) {
  const valid = (x,min,max) => Number.isSafeInteger(x) && x>=min && x<=max;
  if (p?.unit==='g') {
    if (!valid(p.promised,1,30000) || !valid(p.empty,0,30000) || !valid(p.full,1,60000) || p.full<=p.empty)
      throw Error('Retake both scale photos. The filled reading must exceed the empty reading.');
    const actual = p.full-p.empty;
    return {actual,ok:actual>=p.promised,detail:p.full+' g − '+p.empty+' g = '+actual+' g net',gap:actual-p.promised};
  }
  if(p?.unit!=='pieces'||!valid(p.promised,1,100)) throw Error('Declare a count between 1 and 100.');
  for(const points of [p.menu,p.top]){
    if(!Array.isArray(points)||!valid(points.length,1,100)||
      points.some(pt=>!Array.isArray(pt)||pt.length!==2||!pt.every(x=>Number.isFinite(x)&&x>=0&&x<=1)))
      throw Error('Tap each piece in both photos to record the counts.');
  }
  return {actual:p.top.length,ok:p.top.length===p.promised&&p.menu.length===p.promised,
    detail:p.menu.length+' in menu · '+p.top.length+' served · '+p.promised+' promised'};
}
export function classify(view) {
  if(!view) return 'Unavailable';
  if(view.nameScore<0.16 || view.alternative-view.nameScore>0.045) return 'Check name';
  return view.nameScore>=0.215 && view.alternative-view.nameScore<0.018 ? 'Plausible' : 'Uncertain';
}
// Conservative triage for a reference that conflicts with both the dish name
// and the rest of the photos. These cosine cutoffs are not probabilities.
export function retakes(model) {
  if(!model)return [];
  return model.views.slice(1).flatMap((v,i)=>{
    // Several photos of screens can look very similar to one another.
    // Strong display-only evidence must not be cancelled by that similarity.
    if(v.displayOnly>.075)return [i];
    if(i===1 && v.displayOnly>0.025 && v.topSimilarity<0.45)return [i];
    const low=v.nameScore<0.12 && v.similarity<0.40;
    const unrelated=i===0?model.views.slice(2).every(other=>other.topSimilarity<0.40):v.topSimilarity<0.40;
    return low&&unrelated?[i]:[];
  });
}
export function signals(check) {
  const findings = new Map();
  const excluded=retakes(check.model);
  check.views.forEach((view,i)=>{
    if(excluded.includes(i))return;
    for (const a of view.result.alerts) {
      if (!['ingredient','count','bowl'].includes(a.kind)) continue;
      if (!findings.has(a.label)) findings.set(a.label, []);
      findings.get(a.label).push(i);
    }
  });
  return [...findings];
}
export function status(check) {
  if(!check) return 'Needs check';
  if(retakes(check.model).length)return 'Retake needed';
  if(check.portion&&!portion(check.portion).ok)return 'Portion mismatch';
  if(check.portion?.unit==='g'&&!check.weightEvidence)return 'Reweigh serving';
  if(check.items?.some(itemWarning))return 'Review details';
  if(signals(check).length || check.model?.views.some(v=>classify(v)==='Check name')) return 'Review details';
  if(!check.model || check.views.some(v=>!v.result.detectorAvailable || v.result.status!=='quiet') ||
     check.model.views.some(v=>classify(v)!=='Plausible')) return 'Review photos';
  return 'No flags';
}

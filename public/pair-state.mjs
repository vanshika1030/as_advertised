// Private practice order. It never writes to the verified menu or scores.
export function compare(menu, meal) {
  return menu.filter(item => !meal.some(other =>
    other.label === item.label && (other.count ?? 1) >= (item.count ?? 1)));
}
export function step(state, action, text='') {
  const next = {...state};
  switch(action) {
    case 'review':
      if(!compare(state.menu,state.meal).some(item=>item.label===text))throw Error('Unknown item.');
      next.reviewed = state.reviewed.includes(text)
        ? state.reviewed.filter(label=>label!==text) : [...state.reviewed,text];
      break;
    case 'replace':
      if(!text || state.fixed)throw Error('Choose the original serving first.');
      next.fixed=text;
      break;
    case 'undo': next.fixed=null;break;
    case 'report':
      if(state.report)throw Error('This order already has a report.');
      if(!text.trim())throw Error('Describe what was different.');
      next.report={note:text.trim().slice(0,500),reply:''};
      break;
    case 'reply':
      if(!state.report || state.report.reply)throw Error('No open report.');
      if(!text.trim())throw Error('Add a reply for the diner.');
      next.report={...state.report,reply:text.trim().slice(0,500)};
      break;
    case 'resolve':
      if(!state.report?.reply)throw Error('Wait for a reply first.');
      next.report={...state.report,resolved:true};
      break;
    default: throw Error('Unknown action.');
  }
  return next;
}
export function readout(state) {
  const gaps=compare(state.menu,state.meal);
  return {gaps, pending:gaps.filter(item=>!state.reviewed.includes(item.label)),
    status:state.report?.resolved?'Resolved':state.report?.reply?'Merchant replied':state.report?'Open report':'',
    current:state.fixed||state.ad, ordered:state.ad};
}

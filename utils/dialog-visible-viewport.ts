/** Keep a modal inside the visible viewport when a touch keyboard covers the layout viewport. */
export function fitDialogToVisibleViewport(dialog:HTMLDialogElement,host:Window=window){
 const viewport=host.visualViewport;
 const names=['position','margin','width','max-height','top','left'];
 const original=names.map(name=>[name,dialog.style.getPropertyValue(name),dialog.style.getPropertyPriority(name)] as const);
 const hadCompact=dialog.hasAttribute('data-compact-viewport');
 let frame:number|null=null;
 const positive=(value:number|undefined,fallback:number)=>typeof value==='number'&&Number.isFinite(value)&&value>0?value:fallback;
 function update(){
  const height=positive(viewport?.height,host.innerHeight),width=positive(viewport?.width,host.innerWidth);
  const top=Number.isFinite(viewport?.offsetTop)?Math.max(0,viewport!.offsetTop):0;
  const left=Number.isFinite(viewport?.offsetLeft)?Math.max(0,viewport!.offsetLeft):0;
  const available=Math.max(0,height-16),panelWidth=Math.max(0,Math.min(512,width-16));
  dialog.style.setProperty('position','fixed');dialog.style.setProperty('margin','0');
  dialog.style.setProperty('max-height',available+'px');dialog.style.setProperty('width',panelWidth+'px');
  dialog.toggleAttribute('data-compact-viewport',height<450);
  const panelHeight=Math.min(available,dialog.getBoundingClientRect().height);
  dialog.style.setProperty('top',(top+Math.max(8,(height-panelHeight)/2))+'px');
  dialog.style.setProperty('left',(left+Math.max(8,(width-panelWidth)/2))+'px');
 }
 function schedule(){if(frame===null)frame=host.requestAnimationFrame(()=>{frame=null;update();});}
 viewport?.addEventListener('resize',schedule);viewport?.addEventListener('scroll',schedule);host.addEventListener('resize',schedule);
 const Observer=(host as Window&{ResizeObserver?:typeof ResizeObserver}).ResizeObserver;
 const observer=Observer?new Observer(schedule):null;observer?.observe(dialog);
 update();
 return ()=>{if(frame!==null)host.cancelAnimationFrame(frame);viewport?.removeEventListener('resize',schedule);viewport?.removeEventListener('scroll',schedule);host.removeEventListener('resize',schedule);observer?.disconnect();
  for(const [name,value,priority]of original){if(value)dialog.style.setProperty(name,value,priority);else dialog.style.removeProperty(name);}
  dialog.toggleAttribute('data-compact-viewport',hadCompact);
 };
}

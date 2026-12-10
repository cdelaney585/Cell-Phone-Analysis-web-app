const reportCss=`
  @page { margin: 15mm; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #fff; color: #152733; font: 10pt/1.45 system-ui, sans-serif; }
  header { border-top: 4pt solid #003b5c; border-bottom: 1pt solid #8ba0af; padding: 10pt 0; margin-bottom: 14pt; }
  .eyebrow { color: #003b5c; font-size: 8pt; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; }
  h1 { color: #003b5c; font-size: 23pt; line-height: 1.15; margin: 3pt 0 0; }
  h2 { color: #003b5c; font-size: 12pt; margin: 0 0 6pt; break-after: avoid; }
  p { margin: 0; }
  dl { display: grid; grid-template-columns: 1fr 2fr 1fr; gap: 0; margin: 0 0 14pt; border: 1px solid #aab9c3; break-inside: avoid; }
  dl div { min-width: 0; padding: 7pt 8pt; }
  dl div + div { border-left: 1px solid #aab9c3; }
  dt { color: #324f60; font-size: 8pt; font-weight: 700; }
  dd { margin: 2pt 0 0; overflow-wrap: anywhere; }
  figure { margin: 0 0 12pt; break-inside: avoid; }
  .map-image { background: #17303e; width: fit-content; max-width: 100%; margin-inline: auto; }
  img { display: block; width: auto; height: auto; max-width: 100%; max-height: 120mm; }
  h1, .report-notes { overflow-wrap: anywhere; }
  .report-notes { margin: 0 0 12pt; }
  .report-notes p { white-space: pre-wrap; }
  @media print { .records { break-before: page; } }
  figcaption { color: #324f60; font-size: 8pt; margin-top: 4pt; overflow-wrap: anywhere; }
  .note { color: #324f60; border-left: 2pt solid #8ba0af; padding-left: 7pt; margin: 0 0 14pt; break-inside: avoid; }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 9pt; font-variant-numeric: tabular-nums; }
  thead { display: table-header-group; }
  th, td { padding: 5pt 6pt; border: 1px solid #b7c5ce; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  th { color: #003b5c; background: #ecf2f6; border-bottom: 1.5pt solid #617e90; }
  tbody tr:nth-child(even) { background: #f5f8fa; }
  tr { break-inside: avoid; }
  @media screen { body { max-width: 900px; margin: 16px auto; padding: 0 16px; } }
`;

export async function printCaseReport({imageUrl, attribution, fictional, zone, range, rows, title, productionDate, author, notes}) {
  const frame=document.createElement('iframe');
  frame.title='Printable case review';
  frame.style.cssText='width:0;height:0;border:0;position:fixed';
  document.body.append(frame);
  try {
    const doc=frame.contentDocument;
    doc.documentElement.lang='en';
    doc.title=title || 'Cell Phone Analysis';
    const make=(tag,parent,text)=>{
      const el=doc.createElement(tag);
      if(text!=null)el.textContent=text;
      parent.append(el);
      return el;
    };
    make('style',doc.head,reportCss);
    const header=make('header',doc.body);
    make('p',header,fictional?'Case review · Fictional example':'Case review').className='eyebrow';
    make('h1',header,doc.title);
    if(productionDate)make('p',header,`Production date: ${productionDate}`);
    if(author)make('p',header,`Author: ${author}`);
    const summary=make('dl',doc.body);
    for(const [label,value] of [['Time zone',zone],['Selected time range',range||'No calls in range'],['Call records',rows.length.toLocaleString()]]){
      const item=make('div',summary);
      make('dt',item,label);
      make('dd',item,value);
    }
    const map=make('figure',doc.body);
    make('h2',map,'2D map');
    const imageBox=make('div',map);imageBox.className='map-image';
    const image=make('img',imageBox);
    image.alt='Current 2D map with visible layers and annotations';
    image.src=imageUrl;
    if(attribution)make('figcaption',map,attribution);
    make('p',doc.body,'A tower match does not pinpoint the device. Sectors show modeled coverage. Lines show call order, not travel routes.').className='note';
    if(notes?.trim()){
      const section=make('section',doc.body);section.className='report-notes';
      make('h2',section,'Notes');
      make('p',section,notes);
    }
    const records=make('section',doc.body);records.className='records';
    make('h2',records,'Call records');
    if(!rows.length)make('p',records,'No call records in the selected range.');
    else {
      const table=make('table',records);
      const cols=make('colgroup',table);
      for(const width of [6,27,17,17,18,15])make('col',cols).style.width=`${width}%`;
      const head=make('tr',make('thead',table));
      for(const label of ['#','Time','Sector','Subscriber','Destination','Status'])make('th',head,label).scope='col';
      const body=make('tbody',table);
      for(const row of rows){const tr=make('tr',body);for(const value of row)make('td',tr,value);}
    }
    await image.decode();
    frame.contentWindow.addEventListener('afterprint',()=>frame.remove(),{once:true});
    frame.contentWindow.focus();
    frame.contentWindow.print();
  } catch(error) {
    frame.remove();
    throw error;
  }
}

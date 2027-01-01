const terms={
  'why-withdraw':['Run ended early','提前結束'],
  comp:['Competition','競賽'],free:['Free ride','自由滑行'],lesson:['Ski school','滑雪教室'],
  day:['Clear day','晴天'],dawn:['First sun','晨曦'],storm:['Snowstorm','暴雪'],
  helmet:['Helmet','頭盔'],pole:['Pole cam','雪杖'],chase:['Chase','追蹤'],judges:['Judges','評審席'],drone:['Drone','空拍'],auto:['Director','自動運鏡'],
  cliff:['Cliff','斷崖'],pillow:['Pillow','雪枕'],lip:['Wind lip','風唇'],bowl:['Bowl','雪盆'],chute:['Chute','陡槽'],couloir:['Couloir','雪溝'],spine:['Spine','雪脊'],
  rock:['Rock','岩石'],powder:['Powder','粉雪'],tracked:['Tracked','壓雪痕'],crust:['Wind crust','風殼雪'],ice:['Ice','冰面'],
  mute:['Mute','交叉內抓'],safety:['Safety','同側抓板'],tail:['Tail','抓板尾'],japan:['Japan','屈膝繞抓'],shifty:['Shifty','扭板'],spread:['Spread eagle','展鷹'],daffy:['Daffy','前後分腿'],
  stomped:['Stomped','穩穩落地'],heavy:['Heavy landing','重落地'], 'back-seat':['Back-seat','重心後傾'],
  bronze:['Bronze','銅牌'],silver:['Silver','銀牌'],gold:['Gold','金牌'],
  line:['Line difficulty','路線難度'],air:['Air & style','騰空與風格'],fluidity:['Fluidity','流暢度'],control:['Control','控制力'],technique:['Technique','技巧'],
  'why-rock':['Caught a rock','撞上岩石'],'why-impact':['Hard impact','落地衝擊過大'],'why-off-axis':['Rotation unfinished','旋轉未完成'],'why-grab':['Late release','放板太晚'],'why-sluff':['Caught by sluff','被流雪捲入'],'why-balance':['Lost balance','失去平衡'],
  'hint-rock':['Look for a snow-filled gap or carry speed off the lip.','尋找積雪的缺口，或保持速度從崖緣起跳。'],
  'hint-impact':['Aim down the fall line and absorb the lip for a shorter flight.','順著坡向，壓低身體通過崖緣，縮短騰空時間。'],
  'hint-off-axis':['Release the rotation early to line up the skis before touchdown.','提早放開旋轉鍵，落地前調整雪板方向。'],
  'hint-grab':['Let go of the grab before the skis meet the snow.','在雪板觸雪前先放手。'],
  'hint-sluff':['Cut across the slope to escape the moving snow.','橫切雪坡，避開身後的流雪。'],
  'hint-balance':['Centre your weight before landing.','落地前將重心移回正中。'],
  'line-0':['Flowing turns through open bowls. One short cliff and room to go around it.','在開闊雪盆連續轉彎。途中有一道可以繞過的矮崖。'],
  'line-1':['Start to your left. Thread two tight couloirs and carry speed over rock bands.','出發後往左，穿越兩條狹窄雪溝，保持速度越過岩帶。'],
  'line-2':['Start to your right. Link four cliffs including the 18 m drop at High Court.','出發後往右，連接東稜四道斷崖，天庭落差達 18 公尺。'],
  slab:['Wind slab','風積雪板'],
  'grade-0':['Open','開闊'], 'grade-1':['Technical','技術'], 'grade-2':['Expert','專家'],
  'lesson-0':['Hold a left turn','持續向左轉'],
  'lesson-1':['Now carve right','現在向右轉'],
  'lesson-2':['Brake to slow down','煞車減速'],
  'lesson-3':['Hold to crouch','長按蓄力'],
  'lesson-4':['Release to jump','放開起跳'],
  'lesson-5':['Let go to land centred','放開按鍵，保持重心平穩落地'],
  'lesson-6':['Ready for the face','準備挑戰雪山']
};

const boardTerms={
  lesson:['Ride school','單板教室'],safety:['Indy','後手抓趾刃'],
  spread:['Method','屈膝抓跟刃'],daffy:['Nose','抓板頭'],
  'hint-off-axis':['Release the rotation early to straighten the board before touchdown.','提早放開旋轉鍵，落地前調整雪板方向。'],
  'hint-grab':['Let go of the grab before the board meets the snow.','在雪板觸雪前先放手。']
};
export function local(language,board=false) {
  const zh=language==='zh';
  const tr=(a,b)=>zh?b:a;
  const term=key=>((board&&boardTerms[key])||terms[key])?.[zh?1:0]||key;
  const name=item=>zh?item.zh:item.name;
  const trick=str=>(zh?str.replaceAll('Backflip','後空翻').replaceAll('Front flip','前空翻').replaceAll('Double ','雙重'):str)
    .replaceAll('Spread eagle',term('spread')).replace(/Mute|Safety|Shifty|Tail|Japan|Daffy/g,w=>term(w.toLowerCase()));
  return {zh,tr,term,name,trick,board};
}
export function languageOf(a) {
  return local(a.settings.language,['run','replay','results','trails','crash'].includes(a.view)?
    a.run.s.board:a.settings.board);
}
export const number=value=>value.toFixed(1);
export function timeText(t){
  const seconds=Math.max(0,Math.floor(t));
  return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
}

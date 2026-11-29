'use strict';

const STOPWORDS = new Set((
  'a an the and or but if because so than then that this these those ' +
  'of to in on at by for with from as into onto about over under after before between through during without within ' +
  'is are was were be been being am do does did doing have has had having ' +
  'it its it\'s he she they we you i him her them us me my your his their our ' +
  'not no nor can could will would shall should may might must ' +
  'there here when where why how which who whom whose what whatever ' +
  'also just very too only ever never always already still even much many more most less least ' +
  'almost enough quite rather nearly perhaps maybe soon later often sometimes usually however therefore thus instead meanwhile otherwise indeed actually especially particularly simply finally forward ' +
  'up down out off away back along around upon across against toward towards past aside apart ' +
  'one two three other another such same own each every all both few several some any none ' +
  'while whereas although though unless until since once '
).split(/\s+/).filter(Boolean));

const PHRASAL_PARTICLES = new Set((
  'up down out off on in over through along around away back by for with into upon past aside apart'
).split(' '));

const FALLBACK_MEANINGS = [
  { word: 'abandon', pos: 'v.', zh: '放弃；抛弃', en: 'to leave someone or something behind' },
  { word: 'ability', pos: 'n.', zh: '能力；才能', en: 'the power or skill to do something' },
  { word: 'absorb', pos: 'v.', zh: '吸收；理解', en: 'to take in a substance or information' },
  { word: 'abstract', pos: 'adj.', zh: '抽象的；理论上的', en: 'existing as an idea rather than a physical thing' },
  { word: 'abundant', pos: 'adj.', zh: '丰富的；充足的', en: 'existing in large quantities' },
  { word: 'accelerate', pos: 'v.', zh: '加速；促进', en: 'to move faster or make something happen sooner' },
  { word: 'accompany', pos: 'v.', zh: '陪伴；伴随', en: 'to go with someone or something' },
  { word: 'accomplish', pos: 'v.', zh: '完成；实现', en: 'to succeed in doing something' },
  { word: 'accurate', pos: 'adj.', zh: '准确的；精确的', en: 'correct and free from mistakes' },
  { word: 'achieve', pos: 'v.', zh: '达到；实现', en: 'to reach a goal through effort' },
  { word: 'adapt', pos: 'v.', zh: '适应；改编', en: 'to change in order to fit new conditions' },
  { word: 'admire', pos: 'v.', zh: '钦佩；欣赏', en: 'to respect or look at with approval' },
  { word: 'advantage', pos: 'n.', zh: '优势；有利条件', en: 'a condition that makes success more likely' },
  { word: 'adventure', pos: 'n.', zh: '冒险；奇遇', en: 'an exciting and unusual experience' },
  { word: 'advocate', pos: 'v.', zh: '提倡；拥护', en: 'to publicly support an idea or action' },
  { word: 'affect', pos: 'v.', zh: '影响；作用于', en: 'to produce a change in something' },
  { word: 'ambitious', pos: 'adj.', zh: '有雄心的；宏大的', en: 'determined to succeed or achieve something' },
  { word: 'ancient', pos: 'adj.', zh: '古代的；古老的', en: 'belonging to a time long ago' },
  { word: 'anxious', pos: 'adj.', zh: '焦虑的；渴望的', en: 'worried or eager about something' },
  { word: 'apparent', pos: 'adj.', zh: '显而易见的；表面上的', en: 'able to be seen or understood clearly' },
  { word: 'appeal', pos: 'n.', zh: '吸引力；呼吁', en: 'an attractive quality or an urgent request' },
  { word: 'appreciate', pos: 'v.', zh: '欣赏；感激', en: 'to recognize the value of something' },
  { word: 'approach', pos: 'n.', zh: '方法；接近', en: 'a way of dealing with something' },
  { word: 'appropriate', pos: 'adj.', zh: '合适的；恰当的', en: 'suitable for a particular situation' },
  { word: 'arise', pos: 'v.', zh: '出现；产生', en: 'to begin to exist or become noticeable' },
  { word: 'artificial', pos: 'adj.', zh: '人造的；人工的', en: 'made by people rather than occurring naturally' },
  { word: 'assume', pos: 'v.', zh: '假定；承担', en: 'to accept something as true without proof' },
  { word: 'atmosphere', pos: 'n.', zh: '气氛；大气层', en: 'the feeling of a place or the air around the earth' },
  { word: 'attempt', pos: 'n.', zh: '尝试；努力', en: 'an effort to do something' },
  { word: 'attractive', pos: 'adj.', zh: '有吸引力的；迷人的', en: 'pleasing to look at or appealing' },
  { word: 'authority', pos: 'n.', zh: '权威；当局', en: 'the power to give orders or make decisions' },
  { word: 'available', pos: 'adj.', zh: '可获得的；有空的', en: 'ready to be used or obtained' },
  { word: 'awareness', pos: 'n.', zh: '意识；认识', en: 'knowledge that something exists' },
  { word: 'balance', pos: 'n.', zh: '平衡；余额', en: 'a steady position or a fair arrangement' },
  { word: 'barrier', pos: 'n.', zh: '障碍；屏障', en: 'something that blocks movement or progress' },
  { word: 'benefit', pos: 'n.', zh: '益处；福利', en: 'a helpful or positive effect' },
  { word: 'brief', pos: 'adj.', zh: '简短的；短暂的', en: 'lasting for a short time' },
  { word: 'capture', pos: 'v.', zh: '捕捉；记录', en: 'to catch or record something' },
  { word: 'celebrate', pos: 'v.', zh: '庆祝；赞美', en: 'to mark a special occasion with enjoyment' },
  { word: 'challenge', pos: 'n.', zh: '挑战；难题', en: 'a difficult task that tests ability' },
  { word: 'circumstance', pos: 'n.', zh: '情况；环境', en: 'a fact or condition connected with an event' },
  { word: 'clarify', pos: 'v.', zh: '澄清；阐明', en: 'to make something easier to understand' },
  { word: 'comfort', pos: 'n.', zh: '舒适；安慰', en: 'a pleasant and relaxed feeling' },
  { word: 'communicate', pos: 'v.', zh: '交流；传达', en: 'to share information or feelings' },
  { word: 'complex', pos: 'adj.', zh: '复杂的；综合的', en: 'having many connected parts' },
  { word: 'concern', pos: 'n.', zh: '担忧；关心', en: 'a feeling of worry or care' },
  { word: 'confident', pos: 'adj.', zh: '自信的；确信的', en: 'feeling sure about yourself or a result' },
  { word: 'consequence', pos: 'n.', zh: '后果；结果', en: 'a result that follows from an action' },
  { word: 'consider', pos: 'v.', zh: '考虑；认为', en: 'to think carefully about something' },
  { word: 'consume', pos: 'v.', zh: '消耗；消费', en: 'to use or eat something' },
  { word: 'contemporary', pos: 'adj.', zh: '当代的；同时代的', en: 'belonging to the present time' },
  { word: 'contribute', pos: 'v.', zh: '贡献；促成', en: 'to give something or help cause a result' },
  { word: 'conversation', pos: 'n.', zh: '对话；交谈', en: 'an informal talk between people' },
  { word: 'convince', pos: 'v.', zh: '说服；使确信', en: 'to cause someone to believe something' },
  { word: 'crucial', pos: 'adj.', zh: '至关重要的；关键的', en: 'extremely important for a result' },
  { word: 'curious', pos: 'adj.', zh: '好奇的；奇特的', en: 'eager to know or learn something' },
  { word: 'declare', pos: 'v.', zh: '宣布；声明', en: 'to say something in a clear and formal way' },
  { word: 'dedicate', pos: 'v.', zh: '投入；奉献', en: 'to give time or effort to a purpose' },
  { word: 'deliberate', pos: 'adj.', zh: '故意的；深思熟虑的', en: 'done on purpose and with careful thought' },
  { word: 'demonstrate', pos: 'v.', zh: '证明；展示', en: 'to show clearly that something is true' },
  { word: 'derive', pos: 'v.', zh: '源自；获得', en: 'to come from or obtain something' },
  { word: 'distinct', pos: 'adj.', zh: '明显的；截然不同的', en: 'clearly different or noticeable' },
  { word: 'efficient', pos: 'adj.', zh: '高效的；有效率的', en: 'working well without wasting resources' },
  { word: 'emerge', pos: 'v.', zh: '出现；显露', en: 'to come into view or become known' },
  { word: 'emphasize', pos: 'v.', zh: '强调；着重', en: 'to give special importance to something' },
  { word: 'encounter', pos: 'v.', zh: '遇到；遭遇', en: 'to meet or experience something unexpectedly' },
  { word: 'encourage', pos: 'v.', zh: '鼓励；促进', en: 'to give support or confidence to someone' },
  { word: 'enhance', pos: 'v.', zh: '提高；增强', en: 'to improve the quality or value of something' },
  { word: 'establish', pos: 'v.', zh: '建立；确立', en: 'to create or prove something firmly' },
  { word: 'evidence', pos: 'n.', zh: '证据；迹象', en: 'facts that show what is true' },
  { word: 'evolve', pos: 'v.', zh: '演变；进化', en: 'to develop gradually over time' },
  { word: 'expand', pos: 'v.', zh: '扩展；膨胀', en: 'to become larger or wider' },
  { word: 'explicit', pos: 'adj.', zh: '明确的；直白的', en: 'stated clearly and in detail' },
  { word: 'explore', pos: 'v.', zh: '探索；探讨', en: 'to travel through or examine an idea' },
  { word: 'familiar', pos: 'adj.', zh: '熟悉的；常见的', en: 'well known from experience' },
  { word: 'feature', pos: 'n.', zh: '特征；特色', en: 'an important or noticeable part of something' },
  { word: 'flexible', pos: 'adj.', zh: '灵活的；可弯曲的', en: 'able to change or bend easily' },
  { word: 'fundamental', pos: 'adj.', zh: '基本的；根本的', en: 'forming the most basic and important part' },
  { word: 'generate', pos: 'v.', zh: '产生；引起', en: 'to produce or create something' },
  { word: 'genuine', pos: 'adj.', zh: '真正的；真诚的', en: 'real and sincere' },
  { word: 'highlight', pos: 'v.', zh: '突出；强调', en: 'to draw attention to something' },
  { word: 'identify', pos: 'v.', zh: '识别；确认', en: 'to recognize or establish who or what something is' },
  { word: 'illustrate', pos: 'v.', zh: '说明；图解', en: 'to explain something with examples or pictures' },
  { word: 'impact', pos: 'n.', zh: '影响；冲击', en: 'a strong effect or force' },
  { word: 'imply', pos: 'v.', zh: '暗示；意味着', en: 'to suggest something without saying it directly' },
  { word: 'inspire', pos: 'v.', zh: '激励；启发', en: 'to fill someone with the urge to do something' },
  { word: 'interpret', pos: 'v.', zh: '解释；理解', en: 'to explain the meaning of something' },
  { word: 'involve', pos: 'v.', zh: '涉及；包含', en: 'to include something as a necessary part' },
  { word: 'maintain', pos: 'v.', zh: '维持；保养', en: 'to keep something in the same condition' },
  { word: 'modify', pos: 'v.', zh: '修改；调整', en: 'to change something slightly' },
  { word: 'motivation', pos: 'n.', zh: '动力；动机', en: 'a reason or desire to act' },
  { word: 'notice', pos: 'v.', zh: '注意到；察觉', en: 'to become aware of something' },
  { word: 'obvious', pos: 'adj.', zh: '明显的；显而易见的', en: 'easy to see or understand' },
  { word: 'opportunity', pos: 'n.', zh: '机会；时机', en: 'a situation that makes something possible' },
  { word: 'outcome', pos: 'n.', zh: '结果；成果', en: 'the final result of a process' },
  { word: 'overcome', pos: 'v.', zh: '克服；战胜', en: 'to succeed in dealing with a difficulty' },
  { word: 'perspective', pos: 'n.', zh: '观点；视角', en: 'a particular way of looking at something' },
  { word: 'persuade', pos: 'v.', zh: '说服；劝说', en: 'to convince someone to do or believe something' },
  { word: 'potential', pos: 'n.', zh: '潜力；可能性', en: 'the ability to develop or succeed in the future' },
  { word: 'practical', pos: 'adj.', zh: '实际的；实用的', en: 'useful and sensible in real situations' },
  { word: 'predict', pos: 'v.', zh: '预测；预言', en: 'to say what will happen in the future' },
  { word: 'preserve', pos: 'v.', zh: '保护；保存', en: 'to keep something in its original state' },
  { word: 'principle', pos: 'n.', zh: '原则；原理', en: 'a basic rule or truth' },
  { word: 'priority', pos: 'n.', zh: '优先事项；优先权', en: 'something treated as more important than others' },
  { word: 'promote', pos: 'v.', zh: '促进；晋升', en: 'to help something grow or move to a higher position' },
  { word: 'reflect', pos: 'v.', zh: '反映；思考', en: 'to show an image or think carefully' },
  { word: 'relevant', pos: 'adj.', zh: '相关的；切题的', en: 'closely connected with the subject' },
  { word: 'rely', pos: 'v.', zh: '依靠；信赖', en: 'to depend on someone or something' },
  { word: 'represent', pos: 'v.', zh: '代表；象征', en: 'to stand for or describe something' },
  { word: 'require', pos: 'v.', zh: '需要；要求', en: 'to need something or demand it officially' },
  { word: 'respond', pos: 'v.', zh: '回应；反应', en: 'to answer or react to something' },
  { word: 'retain', pos: 'v.', zh: '保留；记住', en: 'to keep or continue to have something' },
  { word: 'significant', pos: 'adj.', zh: '重要的；显著的', en: 'important or large enough to notice' },
  { word: 'strategy', pos: 'n.', zh: '策略；战略', en: 'a plan for achieving a goal' },
  { word: 'struggle', pos: 'v.', zh: '挣扎；努力', en: 'to try hard against a difficulty' },
  { word: 'sufficient', pos: 'adj.', zh: '足够的；充分的', en: 'as much as is needed' },
  { word: 'sustain', pos: 'v.', zh: '维持；支撑', en: 'to keep something going over time' },
  { word: 'temporary', pos: 'adj.', zh: '暂时的；临时的', en: 'lasting for only a limited time' },
  { word: 'tolerate', pos: 'v.', zh: '容忍；耐受', en: 'to accept something unpleasant without protest' },
  { word: 'transform', pos: 'v.', zh: '转变；改变', en: 'to change something completely' },
  { word: 'unique', pos: 'adj.', zh: '独特的；唯一的', en: 'being the only one of its kind' },
  { word: 'valuable', pos: 'adj.', zh: '有价值的；宝贵的', en: 'having great worth or importance' },
  { word: 'visible', pos: 'adj.', zh: '可见的；明显的', en: 'able to be seen or noticed' }
];

const WORD_BANK = (
  'a able about above accept access accident according account achieve across act action active activity actual actually add address admit adult advance advantage adventure advice affect after again against age agency agent ago agree agreement ahead air all allow almost alone along already also although always among amount analysis and animal another answer any anyone anything apart appeal appear apply approach area argue arm around arrive art article artist as ask assume at attack attention audience author authority available avoid away baby back bad bag ball bank bar base be beat beautiful because become bed before begin behavior behind believe benefit best better between beyond big bill bit black blood blue board body book born both box boy break bring brother budget build building business but buy by call camera campaign can candidate capital car card care career carry case catch cause cell center central century certain certainly chair challenge chance change character charge check child choice choose church citizen city civil claim class clear clearly close coach cold collection college color come commercial common community company compare computer concern condition conference consider consumer contain continue control cost could country couple course court cover create crime cultural culture cup current customer cut dark data daughter day dead deal death debate decade decide decision deep defense degree describe design despite detail determine develop development die difference different difficult dinner direction director discover discuss discussion disease do doctor dog door down draw dream drive drop drug during each early east easy eat economic economy edge education effect effort eight either election else employee end energy enjoy enough enter entire environment especially establish even evening event ever every everybody everyone everything evidence exactly example executive exist expect experience expert explain eye face fact factor fail fall family far fast father fear federal feel feeling few field fight figure fill film final finally financial find fine finger finish fire firm first fish five floor fly focus follow food foot for force foreign forget form former forward four free friend from front full fund future game garden general generation get girl give glass go goal good government great green ground group grow growth guess gun guy hair half hand hang happen happy hard have he head health hear heart heat heavy help her here herself high him himself history hit hold home hope hospital hot hotel hour house how however huge human hundred husband idea identify if image imagine impact important improve in include including increase indeed indicate individual industry information inside instead institution interest interesting international interview into investment involve issue it item its itself job join just keep key kid kill kind kitchen know knowledge land language large last late later laugh law lawyer lay lead leader learn least leave left leg legal less let letter level lie life light like likely line list listen little live local long look lose loss lot love low machine main maintain major make man manage management manager many market marriage material may maybe me mean measure media medical meet meeting member memory mention message method middle might military million mind minute miss mission model modern moment money month more morning most mother mouth move movement movie much music must my myself name nation national natural nature near nearly necessary need network never new news newspaper next nice night no none nor north not note nothing notice now number occur off offer office officer official often oh oil ok old on once one only onto open operation opportunity option or order organization other others our out outside over own owner page pain painting paper parent part participant particular particularly partner party pass past patient pattern pay peace people per perform performance perhaps period person personal phone physical pick picture piece place plan plant play player point police policy political politics poor popular population position positive possible power practice prepare present president pressure pretty prevent price private probably problem process produce product production professional professor program project property protect prove provide public pull purpose push put quality question quickly quite race radio raise range rate rather reach read ready real reality realize really reason receive recent recently recognize record red reduce reflect region relate relationship religious remain remember remove report represent require research resource respond response responsibility rest result return reveal rich right rise risk road rock role room rule run safe same save say scene school science scientist score sea season seat second section security see seek seem sell send senior sense series serious serve service set seven several shake share she shoot short should shoulder show side sign significant similar simple simply since sing single sister sit site situation six size skill small smile so social society soldier some somebody someone something sometimes son song soon sort sound source south space speak special specific speech spend sport spring staff stage stand standard star start state statement station stay step still stock stop store story strategy street strong structure student study stuff style subject success such suddenly suffer suggest summer support sure surface system table take talk task tax teach teacher team technology television tell ten tend term test than thank that the their them themselves then theory there these they thing think third this those though thought thousand threat three through throughout throw thus time to today together tonight too top total tough toward town trade traditional training travel treat treatment tree trial trip trouble true truth try turn two type under understand unit until up upon us use usually value various very victim view violence visit voice vote wait walk wall want war watch water way we weapon wear week weight well west what whatever when where whether which while white who whole whom whose why wide wife will win wind window wish with within without woman wonder word work worker world worry would write writer wrong yard yeah year yes yet you young your yourself ' +
  'abandon ability absorb abstract abundant accelerate accompany accomplish accurate achieve adapt admire advantage adventure advocate affect ambitious ancient anxious apparent appeal appreciate approach appropriate arise artificial assume atmosphere attempt attractive authority available awareness balance barrier benefit brief capture celebrate challenge circumstance clarify comfort communicate complex concern confident consequence consume contemporary contribute conversation convince crucial curious declare dedicate deliberate demonstrate derive distinct efficient emerge emphasize encounter encourage enhance establish evidence evolve expand explicit explore familiar feature flexible fundamental generate genuine highlight identify illustrate impact imply inspire interpret involve maintain modify motivation notice obvious opportunity outcome overcome perspective persuade potential practical predict preserve principle priority promote reflect relevant rely represent require respond retain significant strategy struggle sufficient sustain temporary tolerate transform unique valuable visible ' +
  'absolute academic acceptable accident accompany accurate achieve acknowledge acquire adequate adjust administer admission adopt advance advertise aesthetic affection afford agenda aggressive agriculture alert alien align allocate alternative amateur ambiguous amend ample analyze annual anticipate anxiety appeal appliance applicable appoint appreciate approve approximate arbitrary architecture archive arrange articulate artificial aspect assemble assess assign assist associate assure athlete atmosphere attach attempt attitude attract attribute automatic available average avoid awkward balance ban barrier basic behavior belief bias bond boost brilliant budget burden campaign capacity capture career category cease challenge character chronic circuit circumstance cite civil claim clarify classic climate collapse colleague combine comment commercial commit communicate community compare compel compensate compete complex component concentrate concept concern conclude conduct confirm conflict confront consequence conserve consider consist consistent constant construct consult contact contain contemporary context contract contrast contribute controversial convenient conventional convert convince cooperate coordinate core corporate correspond crucial cultural curious current cycle damage debate decade decline decorate dedicate defend define deliberate deliver demand demonstrate denote deny depend depict derive describe deserve desire despite detail detect determine develop device devote diagnose differ digital dilemma diminish discipline disclose discourse dismiss display dispute distinct distribute diverse document domestic dominate doubt dramatic duration dynamic eager economic efficient elaborate element eliminate emerge emphasis emphasize employ enable encounter encourage endure enhance ensure enthusiasm environment episode establish estimate evaluate eventually evidence evolve examine exceed exchange exclude exhibit expand expect explicit exploit explore expose express extend external extract extraordinary factor feature federal finance flexible focus forecast formal former foundation frequent function fundamental generate genuine gesture global grant guarantee habit highlight horizon identify illustrate impact imply impose impress improve incident include increase indicate individual influence inform initial innovate insight inspire install instance institute intend interact interpret involve isolate issue journey judge justify knowledge labor lack launch legal limit link locate maintain major manage measure method minor modify motivation negative negotiate network neutral notice obtain obvious occur offer operate opinion opportunity oppose option organize origin outcome outline overcome participate particular perform permanent perspective persuade phase phenomenon policy potential practical predict prefer prepare presence previous principle priority process produce profession profit progress project promote propose protect provide publish purchase purpose qualify question rapid reach react realize recognize recommend recover reduce reflect reform regard region register regulate reject relate release relevant rely remain remember remove represent require research respond restrict result retain reveal review revise reward routine satisfy schedule scope section select sense separate serious serve settle significant similar simple situation source specific stable standard status strategy stress structure struggle succeed sufficient suggest suitable support surface survey survive sustain task technique temporary tend theory threat tolerate tradition transfer transform trend typical understand unique universal update urgent usual valuable various version visible vision volume welfare willing witness ' +
  'airport arrange battery blanket borrow bottle branch bridge camera candle carpet castle chicken circle cloudy coffee corner cotton country courage cousin culture curious damage danger daughter daylight decide degree deliver dessert detail develop dinner direct doctor dragon drawer dream dress driver earth easily effort eleven empty engine evening event exact except exercise factory failure famous feather festival fifteen finger finish flower forest forty forward freedom Friday garden gather gentle gift golden grass ground growth guard guest guitar hammer happy health heaven history holiday honest hospital human hungry husband island jacket journey kitchen ladder language large later laughter lawyer leader lemon letter library listen little lucky machine magic market meadow measure medicine middle minute mirror modern Monday money morning mountain music nature needle neighbor never night noise north number ocean offer often orange order other paint parent pattern pencil people pepper perfect picture pillow planet pocket poetry police potato prepare pretty promise purple question quiet radio really reason receive remember repair report river rocket round school science season second sentence seven shadow should shoulder silent silver simple sister sleep slowly small smile snow soldier sorry sound south space speak spirit spring square stamp station story street strong student summer Sunday supply surprise table teacher temple thank theater thirty thought through thunder ticket today together tomato tomorrow travel trouble Tuesday twelve uncle understand valley village visit voice water weather Wednesday window winter woman wonder yellow yesterday young '
).split(/\s+/).filter(word => /^[a-z]+$/.test(word) && word.length > 1);

const COMMON_WORDS = Array.from(new Set(WORD_BANK)).filter(word => !STOPWORDS.has(word) || word.length <= 3);

const SAMPLES = [
  {
    id: 'noticing',
    title: 'The Quiet Power of Noticing',
    label: '生活随笔',
    text: `The most valuable skill I learned last year was not a new language or a clever formula. It was the simple habit of noticing.

On an ordinary morning, the city offers a hundred small invitations. Steam rises from a bakery window. A woman waters the plants outside her door. The light shifts across the pavement, and for a moment the street looks like a stage waiting for its actors. Most of us walk past these scenes without seeing them.

Noticing is not the same as looking. Looking is passive; noticing requires attention. It means slowing down enough to ask what is really there. When we practice this kind of attention, ordinary details begin to connect. We remember the face of the bus driver, the rhythm of a familiar song, the exact shade of green before rain.

The reward is not only a richer memory of the day. Attention is also a form of respect. To notice someone is to tell them, without words, that they matter. In a world designed to distract us, that small act feels almost radical.

So tomorrow, leave your phone in your pocket for one extra block. Let the ordinary world surprise you. You might discover that you have been surrounded by stories all along.`
  },
  {
    id: 'coast',
    title: 'A Letter from the Coast',
    label: '书信叙事',
    text: `Dear Mira,

I have been at the coast for three days now, and the weather has finally turned. This morning the sea was calm enough to reflect the whole sky, and the fishing boats looked as if they were floating on glass.

I came here to finish the book I keep failing to write. Instead, I have spent most of my time walking. Yesterday I followed a narrow path through the dunes and found a small wooden bench facing the water. I sat there until the light began to fade. There was no phone signal, no music, only the sound of waves folding over themselves again and again.

It is strange how quickly we forget that silence can be generous. At home, every hour is crowded with small demands. Here, the day asks very little of me, and somehow I get more done.

I will stay until Friday. If the weather holds, I plan to take the ferry across the bay and visit the old lighthouse. You would love it. You always notice the things other people walk past.

Write back when you can. Tell me what the city sounds like now.

With love,
Elena`
  },
  {
    id: 'slow-reading',
    title: 'Why We Read Slowly',
    label: '观点短文',
    text: `We live in an age of efficient reading. Headlines promise to summarize a book in five minutes. Applications count our words per minute as if speed were the only measure of understanding. Yet some books refuse to be hurried.

To read slowly is to accept that meaning arrives in layers. A sentence may surprise us on a first reading, but its deeper logic appears only when we return. We begin to hear the rhythm of the writer's mind. We notice which details are repeated, which questions are avoided, and which images carry more weight than their surface suggests.

Slow reading is not a luxury reserved for scholars. It is a practical way of paying attention. When we slow down, we give ourselves time to disagree, to wonder, and to connect an idea with our own experience. A book read this way becomes less like information and more like a conversation.

The goal is not to read fewer books or to turn every page into a lesson. The goal is simply to stay long enough for the text to speak. In that pause, reading becomes what it was always meant to be: a meeting between two minds.`
  }
];

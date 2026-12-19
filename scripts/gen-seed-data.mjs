// 生成最小样例词表/词典（TODO-SOURCE：正式发版前以核验许可的完整数据替换）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'data-packs/src');
const sources = [
  { name: 'ECDICT（样例占位）', license: 'MIT', url: 'https://github.com/skywind3000/ECDICT' },
  { name: '自建分级词表（样例占位）', license: 'Project-Owned', url: 'https://example.invalid/self-built' },
];

const LEVEL_WORDS = {
  L0: `the be to of and a in that have i it for not on with he as you do at this but his by from they we say her she or an will my one all would there their what so up out if about who get which go me when make can like time no just him know take people into year your good some could them see other than then now look only come its over think also back after use two how our work first well way even new want because any these give day most us is are was were been has had did does said made went came took saw knew got gave found thought told felt left kept began`.split(/\s+/),
  L1: `government company market policy report public system service national international develop development research result increase reduce provide require include involve however although therefore economic political social cultural environment technology energy industry business finance investment product customer quality manage management project process create improve support change level value local global region community education health security growth strategy effective efficient analysis approach benefit challenge impact issue method available`.split(/\s+/),
  L2: `subsidy scheme criticism critic argue distort market tariff regulation compliance negotiate coalition revenue deficit inflation monetary fiscal stimulus recession recovery productivity innovation infrastructure regulation litigation scrutiny leverage stakeholder mandate incentive volatility dividend portfolio equity liability merger acquisition procurement benchmark`.split(/\s+/),
  L3: `advocacy ambiguity austerity benevolent candid catalyst coherent consensus constraint contentious conventional credibility deficit demographic deregulation discretionary disparity divergent eclectic empirical endorse exacerbate expedite extrapolate feasible friction grassroots hegemonic impasse incentivize incumbent indigenous inequity interventionist juxtapose legitimacy mitigate monolithic nuance obsolete paradigm pervasive pragmatic precedent proliferation protagonist reciprocal rhetoric salient skeptical stagnation subsidize tangible trajectory ubiquitous underlying viable`.split(/\s+/),
  L4: `abstruse acumen admonish affable alacrity ambivalent anachronism anathema antipathy apocryphal arcane ascetic assiduous augur austere banal beleaguer bifurcate bombastic cacophony capricious castigate catharsis chicanery circumspect cogent conflate contrite cupidity debacle declivity deference desultory diatribe didactic diffident dilettante disingenuous disparate dogmatic ebullient effrontery egregious enervate ephemeral equivocal ersatz esoteric eulogy evanescent execrable exhort extant fastidious fatuous felicitous foment fulsome garrulous grandiloquent gregarious hapless harangue iconoclast ignominious impecunious imperious implacable inchoate ineffable inscrutable insidious intransigent invective irascible laconic lassitude laudable lugubrious mawkish mendacious mercurial misanthrope munificent nascent nebulous nefarious obdurate obfuscate officious ostensible panacea paragon parsimonious paucity pedagogue pellucid penurious perfidy perfunctory perspicacious pertinacious phlegmatic pithy plaintive polemic portentous precipitate prevaricate probity proclivity prodigal profligate prolix propensity propitious puerile pusillanimous querulous quisling recalcitrant recondite refractory renege repudiate rescind sagacious salubrious sanguine sardonic scurrilous sedulous soporific specious spurious stolid strident surreptitious sycophant taciturn tautology temerity tenacious tendentious tepid torpid tractable trenchant truculent turpitude umbrage unconscionable unctuous vacillate venerate veracious verbose vexatious vicissitude vilify vituperate vociferous voluble wanton winsome zealous`.split(/\s+/),
  L5: `abnegation abscond acerbic acquiesce adamantine adjure adumbrate aegis aesthete afflatus aggrandize algid alluvial amanuensis ambage anodyne antediluvian apotheosis apposite arcanum argosy asseverate atavistic aubade augury autochthonous avatar baleful bathyal bedizen bellwether benison bibulous bilious blandishment bolide borborygmus bowdlerize brachiate bucolic caducity calumny canard captious carapace celerity cenotaph chary chthonic circumlocution clarion cloy coeval collogue comity compunction concupiscence confabulate congery consilient contumacious copious coruscating corybantic crepuscular cynosure dandified daedal debouch decorous defenestration delectation demarche demimonde denouement desiccated desideratum desuetude deus ex machina diacritic diaschisma didactic dilatory dint diorama discalced diseuse dissilient distrait diuturnal dithyramb docent dolce far niente doppelganger dormitive doughty dragoman dubiety dulcet eidetic elan emolument encomium engram entelechy eolian epigone epiphany eristic erotesis eschatology esprit de corps eudaemonia eurhythmic euthenic evanesce ex cathedra exegesis exiguous exordium expatiate factitious falderal farrago fatidic febrile festschrift fiat filiopietistic flagitious flaneur flibbertigibbet florilegium foudroyant fugleman fuliginous funambulist galvanic gaucherie gemutlich glabrous gnomic gradgrind hagiography halcyon hebetude heliotrope herpetology heterodox heuristic histrionics hobbledehoy holophrase homunculus horripilation hubris hypnagogic ichor iconolatry ideation ignis fatuus illimitable imbroglio immure impalpable impetiginous inanition inaugural incondite incunabula indefatigable ineluctable infundibuliform ingratiate insouciance intaglio inter alia inured inveigh inveterate irrefragable iterum jactitation janissary jocose jocund juggernaut juvenescence kaleidoscopic katabasis ken kenspeckle laconism lambent lamia largesse lassitude latitudinarian legerdemain lemures lenticular leporine leviathan lexicographer libation limpid lissome litany locution logorrhea lucubration luscious macrocosm malinger mammon manqué martial maugre maunder mazy meed megrim melange meliorism memorabilia mendicant meretricious metempsychosis miasma mien millefleur minatory mirific misoneism mnemonics moiety mollify mordant moribund mumpsimus myrmidon mystagogy nabob naif namby-pamby nani narcotic nates nepenthe nescience nictitate nidorous nimbus nisus nocturne nonce nosology notochord noxious nubilous nugatory obnubilate obloquy obscurantism obsequies obstreperous obumbrate ocellated ochlocracy oenophile oleaginous omphalos onanistic oneiric onomastic ontogeny ophidian opprobrium optimates oracular orchestration orgiastic orison orotund orthography osculant osseous ostler otiose overweening paladin palingenesis palimpsest palter panegyric pantagruelian parabasis paradigm parabolic paraclete paragoge parataxis pareidolia parlous parvenu pasquinade patavinity pathognomy peccant pejorative pelagic penumbra peroration persiflage peripatetic periphrasis pertinacious phantasmagoria philippic philodox philter phrenology pietism pinion plangent pleonasm pleroma plumbage pollux polyhistor pontificate portmanteau posology potamic practicability prelapsarian prenominate prescience preterite pretermission primogeniture probative procathedral proceleusmatic procrustean proem prolegomena prolepsis prosopopoeia protean prothalamion protreptic provenience psittacine psychopomp ptolemaic pudent pudicity puerilities pugilistic pulchritude pullulate punctilio pyrrhic quiddity quiescent quintessence quisquilian quodlibet rabulous raconteur raddled raillery ramose ratiocination rebarbative recrudescence redolent redundance refectory refulgent reify remonstrance renaissant renitency repoussé reps ressentiment reticulum revanchist rhapsode rhetorician rhumb rident rimaceous roborean rodomontade rogation rorulent rostrate rubescent rubric rutilant sacerdotal saccharine sacrosanct sagittate salacious salmagundi salvific sanctimony sanguinary sapient sarcophagous saturnine scansion schadenfreude schlemeil sciamachy scintilla scoriac scotoma scribbler scrine scrupulous scrutator scythe secluding sectary secus sedition segno seleuos semasiology semiotics senectitude sententious septentrion seriatim serotine sesquipedalian settler severally sibilant siccative sigil simony simpliciter simulacrum sinciput sinecure singultus sitology sobriquet socinian solatium solfeggio somnambulism somnolent sonant sophism soporiferous sordid sortilege spagyric spanipelagic spasmodic spatchcock speleology spermatic sphacelate sphenoid splenetic spoliarium sponge sprightly stabile stacte stagy stasimon steganography steganopodous stellify stenography stercoraceous stertorous stibial stichomythia stigmatophilist stilted stipe stipes stochastically stoic stolidity stomatic strabismus strath stratocracy strepent strobile stultify stultiloquence stumper stupa stupendous stuppatory stychomythia stylite styptic subdolous subfusc subitaneous sublapsarian subreption subsultory subtegulaneous subterfuge subtilty subula succedaneum succiferous succubus suda sudatory sudorific suet sufflamen suffragan sugillate sulcate sulfureous summum bonum superbia supererogation superfetate superfluidity supernal supine suppedaneum supplant suppletory suppo surbase surcease surcingle surd surmise surmullet surrebutter surrejoinder surroyal susurrant susurrus sutler syllabub syllogism sylphlike symbolics symmetrophobia symposiac synaesthesia synarthrosis syncope synecdoche synteresis syrtis systematology syzygy tabes tabescent tablature taciturnity taedium tædium talaria talionic tamis tanglefoot tantivy tantra tapetum tarantism taratantara tardigrade tarlatan tarnal tarsus tatterdemalion tautochrome tawny-tegulated teleology tellurian telos temerarious temperamentive temporality tenebrific tenebrous tenuity tephra tepidity teratology tergiversate terminus terpsichorean terrigenous tesselated tessera testamentary tetanoid tetragon tetchy teutonic thalamus thalassic thaumaturge thearchy theca theodicy theophany theophorous theosophy therapeutae thersitical theurgist thigmotaxis thiophile thole threnody threnos thridace thurible thurifer thymene thyroid thyrse thyrsoid tigrine tigurine tilbury timocracy tinct tinctorial tiro tithing titubation tmesis tocology toga togated toise tolbooth tolutiloquent tombal tonasthenia tonitruous tonnelle tonsure topiarian toplofty torcular torcularian torpidity torrefy torse torsi torsion torsi torsk tortile tortuosities torula torus tosticated totidem toties quoties totipalmate toupet tourbillion tournure tousy toxophilite trabeated trabucous tracheate traditive tragal tralucent tralatitious tramontane tranquillize transenna transfretation transiliency transpicuous trapezohedron trappings travertine travesty trembling tregetour tremellose tremolando trencher trenchantness trepanned trephine trepidation triadelphous triadic triakisoctahedron triangular tripestone tripetalous trireme tristisonous trisulc triternate tritheism triumphance triumvir triumvirate trochal trochantine trochee trochilics trochiscus trochite trochlea trochoid trogon troilism trolldom trollop trompe trompil tronage trone tronke trophied trophonian tropidine tropine tropology troth trover trow trubu trucidation trudgeon true-penny truffle trug trull trullization truncal truncation trunnion truss trutination trygon tryma tryst tuberculization tubicorn tubiform tubivalve tubule tucet tucket tuft tulle tumber tumbler tumid tumidity tumulous tunbellied tund tunhoof tunica tunion tunlike tup tuque turbary turbellar turbinated turbinite turbo turbot turcism turfage turgescent turgid turgidity turlupin turm turma turmerol turpeth turpitude turrel turriculated turtle tussah tussis tussock tutelar tutelary tutiorism twaddle twiggen twinship tycoon tychism tyke tylerization tylopod tymbal tympanize tympanum tynd tynwald type typecast typification tyranize tyranny tyrant tyrociny tyro toxophilite`.split(/\s+/),
};

// 释义样例（≥150 词，按首字母分片）
const LEX = {
  the: ['/ðə/', 'art.', '这；那'], be: ['/biː/', 'v.', '是；存在'], of: ['/əv/', 'prep.', '……的'], and: ['/ænd/', 'conj.', '和；并且'],
  in: ['/ɪn/', 'prep.', '在……里'], that: ['/ðæt/', 'pron.', '那个'], have: ['/hæv/', 'v.', '有；拥有'], it: ['/ɪt/', 'pron.', '它'],
  for: ['/fɔːr/', 'prep.', '为了；因为'], not: ['/nɒt/', 'adv.', '不；没有'], on: ['/ɒn/', 'prep.', '在……上'], with: ['/wɪð/', 'prep.', '和；带有'],
  they: ['/ðeɪ/', 'pron.', '他们'], say: ['/seɪ/', 'v.', '说；表明'], this: ['/ðɪs/', 'pron.', '这；这个'], but: ['/bʌt/', 'conj.', '但是'],
  from: ['/frɒm/', 'prep.', '来自；从'], about: ['/əˈbaʊt/', 'prep.', '关于；大约'], people: ['/ˈpiːpl/', 'n.', '人们；民族'], time: ['/taɪm/', 'n.', '时间；次数'],
  know: ['/nəʊ/', 'v.', '知道；了解'], government: ['/ˈɡʌvənmənt/', 'n.', '政府；治理'], company: ['/ˈkʌmpəni/', 'n.', '公司；陪伴'], market: ['/ˈmɑːkɪt/', 'n.', '市场；行情'],
  policy: ['/ˈpɒləsi/', 'n.', '政策；方针'], report: ['/rɪˈpɔːt/', 'n.', '报告；报道'], public: ['/ˈpʌblɪk/', 'adj.', '公共的；公开的'], system: ['/ˈsɪstəm/', 'n.', '系统；制度'],
  service: ['/ˈsɜːvɪs/', 'n.', '服务；服役'], national: ['/ˈnæʃnəl/', 'adj.', '国家的；全国的'], international: ['/ˌɪntəˈnæʃnəl/', 'adj.', '国际的'], develop: ['/dɪˈveləp/', 'v.', '发展；开发'],
  development: ['/dɪˈveləpmənt/', 'n.', '发展；进展'], research: ['/rɪˈsɜːtʃ/', 'n.', '研究；调查'], result: ['/rɪˈzʌlt/', 'n.', '结果；导致'], increase: ['/ɪnˈkriːs/', 'v.', '增加；提高'],
  reduce: ['/rɪˈdjuːs/', 'v.', '减少；降低'], provide: ['/prəˈvaɪd/', 'v.', '提供；规定'], require: ['/rɪˈkwaɪə/', 'v.', '要求；需要'], include: ['/ɪnˈkluːd/', 'v.', '包括；包含'],
  involve: ['/ɪnˈvɒlv/', 'v.', '涉及；卷入'], however: ['/haʊˈevə/', 'adv.', '然而；不过'], although: ['/ɔːlˈðəʊ/', 'conj.', '虽然；尽管'], therefore: ['/ˈðeəfɔː/', 'adv.', '因此；所以'],
  economic: ['/ˌiːkəˈnɒmɪk/', 'adj.', '经济的；经济上的'], political: ['/pəˈlɪtɪkl/', 'adj.', '政治的'], social: ['/ˈsəʊʃl/', 'adj.', '社会的；社交的'], cultural: ['/ˈkʌltʃərəl/', 'adj.', '文化的'],
  environment: ['/ɪnˈvaɪrənmənt/', 'n.', '环境；周围状况'], technology: ['/tekˈnɒlədʒi/', 'n.', '技术；工艺'], energy: ['/ˈenədʒi/', 'n.', '能源；精力'], industry: ['/ˈɪndəstri/', 'n.', '工业；行业'],
  business: ['/ˈbɪznəs/', 'n.', '商业；生意'], finance: ['/ˈfaɪnæns/', 'n.', '金融；财政'], investment: ['/ɪnˈvestmənt/', 'n.', '投资；投入'], product: ['/ˈprɒdʌkt/', 'n.', '产品；产物'],
  customer: ['/ˈkʌstəmə/', 'n.', '顾客；客户'], quality: ['/ˈkwɒləti/', 'n.', '质量；品质'], manage: ['/ˈmænɪdʒ/', 'v.', '管理；设法做到'], management: ['/ˈmænɪdʒmənt/', 'n.', '管理；管理层'],
  project: ['/ˈprɒdʒekt/', 'n.', '项目；工程'], process: ['/ˈprəʊses/', 'n.', '过程；流程'], create: ['/kriˈeɪt/', 'v.', '创造；创建'], improve: ['/ɪmˈpruːv/', 'v.', '改善；提高'],
  support: ['/səˈpɔːt/', 'v.', '支持；支撑'], change: ['/tʃeɪndʒ/', 'n.', '变化；改变'], level: ['/ˈlevl/', 'n.', '水平；级别'], value: ['/ˈvæljuː/', 'n.', '价值；数值'],
  local: ['/ˈləʊkl/', 'adj.', '当地的；局部的'], global: ['/ˈɡləʊbl/', 'adj.', '全球的；整体的'], region: ['/ˈriːdʒən/', 'n.', '地区；区域'], community: ['/kəˈmjuːnəti/', 'n.', '社区；群体'],
  education: ['/ˌedʒuˈkeɪʃn/', 'n.', '教育；培养'], health: ['/helθ/', 'n.', '健康；卫生'], security: ['/sɪˈkjʊərəti/', 'n.', '安全；保障'], growth: ['/ɡrəʊθ/', 'n.', '增长；成长'],
  strategy: ['/ˈstrætədʒi/', 'n.', '战略；策略'], effective: ['/ɪˈfektɪv/', 'adj.', '有效的；生效的'], efficient: ['/ɪˈfɪʃnt/', 'adj.', '高效的；有效率的'], analysis: ['/əˈnæləsɪs/', 'n.', '分析；解析'],
  approach: ['/əˈprəʊtʃ/', 'n.', '方法；接近'], benefit: ['/ˈbenɪfɪt/', 'n.', '利益；好处'], challenge: ['/ˈtʃælɪndʒ/', 'n.', '挑战；质疑'], impact: ['/ˈɪmpækt/', 'n.', '影响；冲击'],
  issue: ['/ˈɪʃuː/', 'n.', '问题；议题'], method: ['/ˈmeθəd/', 'n.', '方法；办法'], available: ['/əˈveɪləbl/', 'adj.', '可获得的；有空的'], subsidy: ['/ˈsʌbsədi/', 'n.', '补贴；补助金'],
  scheme: ['/skiːm/', 'n.', '计划；方案'], criticism: ['/ˈkrɪtɪsɪzəm/', 'n.', '批评；指责'], critic: ['/ˈkrɪtɪk/', 'n.', '批评家；评论者'], argue: ['/ˈɑːɡjuː/', 'v.', '争论；主张'],
  distort: ['/dɪˈstɔːt/', 'v.', '扭曲；使失真'], tariff: ['/ˈtærɪf/', 'n.', '关税；价目表'], regulation: ['/ˌreɡjuˈleɪʃn/', 'n.', '法规；监管'], compliance: ['/kəmˈplaɪəns/', 'n.', '合规；遵从'],
  negotiate: ['/nɪˈɡəʊʃieɪt/', 'v.', '谈判；协商'], coalition: ['/ˌkəʊəˈlɪʃn/', 'n.', '联盟；联合政府'], revenue: ['/ˈrevənjuː/', 'n.', '收入；税收'], deficit: ['/ˈdefɪsɪt/', 'n.', '赤字；亏损'],
  inflation: ['/ɪnˈfleɪʃn/', 'n.', '通货膨胀'], monetary: ['/ˈmʌnɪtri/', 'adj.', '货币的；金融的'], fiscal: ['/ˈfɪskl/', 'adj.', '财政的；国库的'], stimulus: ['/ˈstɪmjələs/', 'n.', '刺激；激励'],
  recession: ['/rɪˈseʃn/', 'n.', '经济衰退；后退'], recovery: ['/rɪˈkʌvəri/', 'n.', '复苏；恢复'], productivity: ['/ˌprɒdʌkˈtɪvəti/', 'n.', '生产率；生产力'], innovation: ['/ˌɪnəˈveɪʃn/', 'n.', '创新；革新'],
  infrastructure: ['/ˈɪnfrəstrʌktʃə/', 'n.', '基础设施'], litigation: ['/ˌlɪtɪˈɡeɪʃn/', 'n.', '诉讼；打官司'], scrutiny: ['/ˈskruːtəni/', 'n.', '审查；细看'], leverage: ['/ˈliːvərɪdʒ/', 'n.', '杠杆；影响力'],
  stakeholder: ['/ˈsteɪkhəʊldə/', 'n.', '利益相关者'], mandate: ['/ˈmændeɪt/', 'n.', '授权；命令'], incentive: ['/ɪnˈsentɪv/', 'n.', '激励；诱因'], volatility: ['/ˌvɒləˈtɪləti/', 'n.', '波动性；易变性'],
  dividend: ['/ˈdɪvɪdend/', 'n.', '股息；红利'], portfolio: ['/pɔːtˈfəʊliəʊ/', 'n.', '投资组合；文件夹'], equity: ['/ˈekwəti/', 'n.', '股权；公平'], liability: ['/ˌlaɪəˈbɪləti/', 'n.', '责任；负债'],
  merger: ['/ˈmɜːdʒə/', 'n.', '合并；并购'], acquisition: ['/ˌækwɪˈzɪʃn/', 'n.', '收购；获得'], procurement: ['/prəˈkjʊəmənt/', 'n.', '采购；获得'], benchmark: ['/ˈbentʃmɑːk/', 'n.', '基准；标杆'],
  ambiguity: ['/ˌæmbɪˈɡjuːəti/', 'n.', '模糊；歧义'], austerity: ['/ɒˈsterəti/', 'n.', '紧缩；朴素'], coherent: ['/kəʊˈhɪərənt/', 'adj.', '连贯的；一致的'], consensus: ['/kənˈsensəs/', 'n.', '共识；一致意见'],
  constraint: ['/kənˈstreɪnt/', 'n.', '约束；限制'], credible: ['/ˈkredəbl/', 'adj.', '可信的；可靠的'], disparity: ['/dɪˈspærəti/', 'n.', '差异；不平等'], empirical: ['/ɪmˈpɪrɪkl/', 'adj.', '经验的；实证的'],
  endorse: ['/ɪnˈdɔːs/', 'v.', '支持；代言'], exacerbate: ['/ɪɡˈzæsəbeɪt/', 'v.', '加剧；恶化'], feasible: ['/ˈfiːzəbl/', 'adj.', '可行的；合理的'], mitigate: ['/ˈmɪtɪɡeɪt/', 'v.', '缓解；减轻'],
  nuance: ['/ˈnjuːɑːns/', 'n.', '细微差别'], obsolete: ['/ˈɒbsəliːt/', 'adj.', '过时的；淘汰的'], paradigm: ['/ˈpærədaɪm/', 'n.', '范式；典范'], pervasive: ['/pəˈveɪsɪv/', 'adj.', '普遍的；弥漫的'],
  pragmatic: ['/præɡˈmætɪk/', 'adj.', '务实的；实用主义的'], rhetoric: ['/ˈretərɪk/', 'n.', '修辞；言辞'], salient: ['/ˈseɪliənt/', 'adj.', '显著的；突出的'], stagnation: ['/stæɡˈneɪʃn/', 'n.', '停滞；萧条'],
  tangible: ['/ˈtændʒəbl/', 'adj.', '有形的；切实的'], trajectory: ['/trəˈdʒektəri/', 'n.', '轨迹；趋势'], ubiquitous: ['/juːˈbɪkwɪtəs/', 'adj.', '无处不在的'], viable: ['/ˈvaɪəbl/', 'adj.', '可行的；能存活的'],
  abstruse: ['/æbˈstruːs/', 'adj.', '深奥的；难懂的'], acumen: ['/ˈækjəmən/', 'n.', '敏锐；洞察力'], ambivalent: ['/æmˈbɪvələnt/', 'adj.', '矛盾的；摇摆的'], arcane: ['/ɑːˈkeɪn/', 'adj.', '神秘的；晦涩的'],
  candid: ['/ˈkændɪd/', 'adj.', '坦率的；直言的'], catalyst: ['/ˈkætəlɪst/', 'n.', '催化剂；促进因素'], cogent: ['/ˈkəʊdʒənt/', 'adj.', '有说服力的'], eclectic: ['/ɪˈklektɪk/', 'adj.', '兼收并蓄的；折衷的'],
  ephemeral: ['/ɪˈfemərəl/', 'adj.', '短暂的；朝生暮死的'], equivocal: ['/ɪˈkwɪvəkl/', 'adj.', '模棱两可的'], esoteric: ['/ˌesəˈterɪk/', 'adj.', '深奥的；专用的'], fastidious: ['/fæˈstɪdiəs/', 'adj.', '挑剔的；一丝不苟的'],
  gregarious: ['/ɡrɪˈɡeəriəs/', 'adj.', '爱社交的；群居的'], iconoclast: ['/aɪˈkɒnəklæst/', 'n.', '反传统者；打破偶像者'], insidious: ['/ɪnˈsɪdiəs/', 'adj.', '潜伏的；阴险的'], laconic: ['/ləˈkɒnɪk/', 'adj.', '简洁的；言简意赅的'],
  mercurial: ['/mɜːˈkjʊəriəl/', 'adj.', '善变的；水星的'], nascent: ['/ˈnæsnt/', 'adj.', '新生的；萌芽的'], obfuscate: ['/ˈɒbfʌskeɪt/', 'v.', '使模糊；混淆'], panacea: ['/ˌpænəˈsiːə/', 'n.', '万灵药；万能之策'],
  parsimonious: ['/ˌpɑːsɪˈməʊniəs/', 'adj.', '节俭的；吝啬的'], perfunctory: ['/pəˈfʌŋktəri/', 'adj.', '敷衍的；例行的'], perspicacious: ['/ˌpɜːspɪˈkeɪʃəs/', 'adj.', '有洞察力的'], pragmatic: ['/præɡˈmætɪk/', 'adj.', '务实的'],
  probity: ['/ˈprəʊbəti/', 'n.', '正直；廉洁'], proclivity: ['/prəˈklɪvəti/', 'n.', '倾向；癖好'], prodigal: ['/ˈprɒdɪɡl/', 'adj.', '挥霍的；慷慨的'], prolific: ['/prəˈlɪfɪk/', 'adj.', '多产的；丰富的'],
  recalcitrant: ['/rɪˈkælsɪtrənt/', 'adj.', '顽抗的；不服从的'], recondite: ['/ˈrekəndaɪt/', 'adj.', '深奥的；晦涩的'], sagacious: ['/səˈɡeɪʃəs/', 'adj.', '睿智的；精明的'], sanguine: ['/ˈsæŋɡwɪn/', 'adj.', '乐观的；自信的'],
  specious: ['/ˈspiːʃəs/', 'adj.', '似是而非的'], spurious: ['/ˈspjʊəriəs/', 'adj.', '虚假的；伪造的'], strident: ['/ˈstraɪdnt/', 'adj.', '尖锐的；刺耳的'], surreptitious: ['/ˌsʌrəpˈtɪʃəs/', 'adj.', '秘密的；偷偷的'],
  taciturn: ['/ˈtæsɪtɜːn/', 'adj.', '沉默寡言的'], tenacious: ['/təˈneɪʃəs/', 'adj.', '顽强的；坚持的'], trenchant: ['/ˈtrentʃənt/', 'adj.', '犀利的；一针见血的'], vacillate: ['/ˈvæsəleɪt/', 'v.', '犹豫；摇摆'],
  venerate: ['/ˈvenəreɪt/', 'v.', '崇敬；敬仰'], verbose: ['/vɜːˈbəʊs/', 'adj.', '冗长的；啰嗦的'], zealous: ['/ˈzeləs/', 'adj.', '热心的；狂热的'], candor: ['/ˈkændə/', 'n.', '坦率；直率'],
  rhetoric: ['/ˈretərɪk/', 'n.', '修辞；花言巧语'], abnegation: ['/ˌæbnɪˈɡeɪʃn/', 'n.', '克己；放弃'], acerbic: ['/əˈsɜːbɪk/', 'adj.', '尖酸的；刻薄的'], anodyne: ['/ˈænədaɪn/', 'adj.', '止痛的；平淡无奇的'],
  apotheosis: ['/əˌpɒθiˈəʊsɪs/', 'n.', '神化；巅峰'], bucolic: ['/bjuːˈkɒlɪk/', 'adj.', '田园的；乡村的'], calumny: ['/ˈkæləmni/', 'n.', '诽谤；诬蔑'], cynosure: ['/ˈsɪnəzjʊə/', 'n.', '焦点；众人注目之物'],
  denouement: ['/deɪˈnuːmɒŋ/', 'n.', '结局；收场'], ephemeral: ['/ɪˈfemərəl/', 'adj.', '短暂的'], fuliginous: ['/fjuːˈlɪdʒɪnəs/', 'adj.', '烟熏的；黑乎乎的'], halcyon: ['/ˈhælsiən/', 'adj.', '宁静的；美好的'],
  hubris: ['/ˈhjuːbrɪs/', 'n.', '傲慢；自大'], ineffable: ['/ɪnˈefəbl/', 'adj.', '难以言表的'], insouciance: ['/ɪnˈsuːsiəns/', 'n.', '漫不经心；无忧无虑'], lambent: ['/ˈlæmbənt/', 'adj.', '闪烁的；轻灵的'],
  mellifluous: ['/məˈlɪfluəs/', 'adj.', '流畅悦耳的'], nonce: ['/nɒns/', 'n.', '临时；当下'], obdurate: ['/ˈɒbdjərət/', 'adj.', '顽固的；冷酷的'], peripatetic: ['/ˌperɪpəˈtetɪk/', 'adj.', '巡游的；逍遥的'],
  quiescent: ['/kwiˈesnt/', 'adj.', '静止的；沉寂的'], redolent: ['/ˈredələnt/', 'adj.', '芬芳的；令人想起的'], sagacious: ['/səˈɡeɪʃəs/', 'adj.', '睿智的'], temerity: ['/təˈmerəti/', 'n.', '鲁莽；大胆'],
  ubiquitous: ['/juːˈbɪkwɪtəs/', 'adj.', '无处不在的'], vicissitude: ['/vɪˈsɪsɪtjuːd/', 'n.', '变迁；兴衰'], winsome: ['/ˈwɪnsəm/', 'adj.', '迷人的；可爱的'], zealotry: ['/ˈzelətri/', 'n.', '狂热；盲从'],
  run: ['/rʌn/', 'v.', '跑；运行'], break: ['/breɪk/', 'v.', '打破；中断'], take: ['/teɪk/', 'v.', '拿；采取'], write: ['/raɪt/', 'v.', '写；写作'],
  lead: ['/liːd/', 'v.', '领导；导致'], build: ['/bɪld/', 'v.', '建造；建立'], think: ['/θɪŋk/', 'v.', '认为；思考'], speak: ['/spiːk/', 'v.', '说话；发言'],
  deal: ['/diːl/', 'n.', '交易；协议'], draw: ['/drɔː/', 'v.', '吸引；绘制'], grow: ['/ɡrəʊ/', 'v.', '增长；成长'], hold: ['/həʊld/', 'v.', '持有；举行'],
  red: ['/red/', 'adj.', '红色的'], tape: ['/teɪp/', 'n.', '胶带；磁带'], wake: ['/weɪk/', 'n.', '尾流；痕迹'], odds: ['/ɒdz/', 'n.', '几率；不和'],
};

const PHRASES = {
  'red tape': { band: 4, meaningZh: '繁文缛节', pos: 'n.' },
  'at odds with': { band: 4, meaningZh: '与……不一致；有分歧', pos: 'phr.' },
  'in the wake of': { band: 4, meaningZh: '紧随……之后；随着', pos: 'phr.' },
  'cut through': { band: 3, meaningZh: '绕过；简化', pos: 'phr.' },
  'draw criticism': { band: 3, meaningZh: '招致批评', pos: 'phr.' },
  'in terms of': { band: 2, meaningZh: '就……而言', pos: 'phr.' },
  'as a result': { band: 2, meaningZh: '因此；结果', pos: 'phr.' },
  'take into account': { band: 3, meaningZh: '考虑到', pos: 'phr.' },
  'in light of': { band: 3, meaningZh: '鉴于；根据', pos: 'phr.' },
  'on the verge of': { band: 4, meaningZh: '濒临；接近于', pos: 'phr.' },
  'come to terms with': { band: 4, meaningZh: '接受；达成协议', pos: 'phr.' },
  'play a role': { band: 2, meaningZh: '发挥作用', pos: 'phr.' },
  'call for': { band: 2, meaningZh: '呼吁；要求', pos: 'phr.' },
  'stem from': { band: 3, meaningZh: '源于；由……引起', pos: 'phr.' },
  'account for': { band: 2, meaningZh: '解释；占比', pos: 'phr.' },
  'bring about': { band: 2, meaningZh: '带来；导致', pos: 'phr.' },
  'carry out': { band: 2, meaningZh: '执行；实施', pos: 'phr.' },
  'in the long run': { band: 2, meaningZh: '从长远看', pos: 'phr.' },
  'by and large': { band: 3, meaningZh: '总的来说', pos: 'phr.' },
  'at stake': { band: 3, meaningZh: '处于危险中；利害攸关', pos: 'phr.' },
  'bear in mind': { band: 2, meaningZh: '记住；考虑到', pos: 'phr.' },
  'in the face of': { band: 3, meaningZh: '面对；不顾', pos: 'phr.' },
  'on behalf of': { band: 3, meaningZh: '代表；为了', pos: 'phr.' },
  'rule out': { band: 2, meaningZh: '排除；否决', pos: 'phr.' },
  'phase out': { band: 4, meaningZh: '逐步淘汰', pos: 'phr.' },
  'roll out': { band: 3, meaningZh: '推出；铺开', pos: 'phr.' },
  'scale back': { band: 4, meaningZh: '缩减；削减', pos: 'phr.' },
  'ahead of': { band: 2, meaningZh: '在……之前；领先', pos: 'phr.' },
  'subject to': { band: 3, meaningZh: '受制于；取决于', pos: 'phr.' },
  'in response to': { band: 2, meaningZh: '回应；作为对……的反应', pos: 'phr.' },
};

const MORPH = {
  am: 'be', is: 'be', are: 'be', was: 'be', were: 'be', been: 'be', being: 'be',
  has: 'have', had: 'have', having: 'have', does: 'do', did: 'do', done: 'do', doing: 'do',
  went: 'go', gone: 'go', goes: 'go', took: 'take', taken: 'take', takes: 'take',
  came: 'come', saw: 'see', seen: 'see', sees: 'see', knew: 'know', known: 'know',
  got: 'get', gotten: 'get', gave: 'give', given: 'give', found: 'find', thought: 'think',
  told: 'tell', felt: 'feel', left: 'leave', kept: 'keep', began: 'begin', begun: 'begin',
  ran: 'run', running: 'run', broke: 'break', broken: 'break', wrote: 'write', written: 'write',
  led: 'lead', built: 'build', drew: 'draw', drawn: 'draw', grew: 'grow', grown: 'grow',
  held: 'hold', said: 'say', made: 'make', paid: 'pay', laid: 'lay', sold: 'sell',
  bought: 'buy', brought: 'bring', caught: 'catch', taught: 'teach', fought: 'fight',
  stood: 'stand', understood: 'understand', spoke: 'speak', spoken: 'speak', children: 'child',
  people: 'people', men: 'man', women: 'woman', feet: 'foot', teeth: 'tooth', mice: 'mouse',
  criteria: 'criterion', phenomena: 'phenomenon', analyses: 'analysis', indices: 'index',
  subsidies: 'subsidy', policies: 'policy', companies: 'company', economies: 'economy',
  economies: 'economy', studies: 'study', argues: 'argue', argued: 'argue', distorting: 'distort',
  distorted: 'distort', schemes: 'scheme', markets: 'market', products: 'product', strategies: 'strategy',
  technologies: 'technology', incentives: 'incentive', regulations: 'regulation', tariffs: 'tariff',
  deficits: 'deficit', revenues: 'revenue', investments: 'investment', industries: 'industry',
  businesses: 'business', challenges: 'challenge', results: 'result', approaches: 'approach',
  measures: 'measure', raising: 'raise', raised: 'raise', cutting: 'cut', growing: 'grow',
  increasing: 'increase', reduced: 'reduce', provided: 'provide', required: 'require', including: 'include',
  involving: 'involve', argued: 'argue', believed: 'believe', suggests: 'suggest', suggested: 'suggest',
  typically: 'typical', increasingly: 'increasing', economically: 'economically',
};

const writeJson = (rel, obj) => {
  const p = path.join(src, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n', 'utf8');
};

// 累积已知词表
const cumulative = new Set();
for (const lv of ['L0', 'L1', 'L2', 'L3', 'L4', 'L5']) {
  LEVEL_WORDS[lv].forEach((w) => cumulative.add(w.toLowerCase()));
  const entries = {};
  [...cumulative].sort().forEach((w) => { entries[w] = 1; });
  writeJson(`vocab/known-${lv}.json`, {
    meta: { packVersion: '2026.1', level: lv, count: Object.keys(entries).length, todoSource: true, sources },
    entries,
  });
}

writeJson('vocab/phrases.json', {
  meta: { packVersion: '2026.1', count: Object.keys(PHRASES).length, sources },
  entries: PHRASES,
});

writeJson('vocab/morph-map.json', {
  meta: { packVersion: '2026.1', count: Object.keys(MORPH).length, sources },
  entries: MORPH,
});

// 词典分片
const shards = {};
for (const ch of 'abcdefghijklmnopqrstuvwxyz') shards[ch] = {};
for (const [lemma, [ipa, pos, zh]] of Object.entries(LEX)) {
  const c = lemma[0].toLowerCase();
  if (!shards[c]) continue;
  shards[c][lemma.toLowerCase()] = { ipa, pos, meaningZh: zh.slice(0, 20), source: 'data_pack' };
}
for (const ch of Object.keys(shards)) {
  writeJson(`lexicon/lex-${ch}.json`, {
    meta: { packVersion: '2026.1', shard: ch, count: Object.keys(shards[ch]).length, todoSource: true, sources },
    entries: shards[ch],
  });
}

console.log('seed pack data generated: lexicon words =', Object.keys(LEX).length, ', phrases =', Object.keys(PHRASES).length, ', morph =', Object.keys(MORPH).length);
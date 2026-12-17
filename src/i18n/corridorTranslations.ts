import type { Lang } from '../types/domain';
import type { CorridorTranslationSchema } from '../types/corridor';

export const CORRIDOR_TRANSLATIONS: Record<Lang, CorridorTranslationSchema> = {
  tk: {
    header: {
      brandSub: 'CASPIAN 3D CORRIDOR',
      actLabel: 'Tapgyr',
      ctaCalculator: 'Ýük hasaplaýjy',
      navAriaLabel: 'Koridor tapgyrlarynyň nawigasiýasy',
      openMenu: 'Menýuny açmak',
      closeMenu: 'Menýuny ýapmak',
    },
    acts: {
      orbit: {
        eyebrow: '01 / ORBITA · 40.02°N 52.95°E',
        title: 'Hazar deňzinden dünýäniň ähli portlaryna',
        subtitle: 'Türkmenbaşy porty we Aşgabat merkezi — bitewi 3D logistika koridory',
        description:
          'Ýerli awtomagistrallary, Orta koridory we Hazar deňiz fiderlerini ýeke-täk konosament astynda birleşdirýän multimodal ulgam. Aşak süýşüriň we ýüküňiz bilen bilelikde ähli tapgyrlardan geçiň.',
        telemetryLabel: '14+ PORT · 16 IŞJEŇ UGUR · 24/7 DISPETÇER',
        ctaLabel: 'Ugry hasapla',
      },
      highway: {
        eyebrow: '02 / MAGISTRAL · ÝERLI DAŞAMA',
        title: 'Türkmenistanyň bäş welaýaty boýunça gündelik gatnawlar',
        subtitle: 'Aşgabat ↔ Türkmenbaşy ↔ Mary ↔ Türkmenabat ↔ Daşoguz',
        description:
          'FTL we LTL awtoulag düzümleri, GPS telemetriýasy we kepillendirilen gowşuryş wagty. Ammaryňyzdan port terminalyna çenli 24–48 sagadyň dowamynda üznüksiz eltip beriş.',
        telemetryLabel: '24–48 SAG · 0.5–22 TONNA · GPS GÖZEGÇILIK',
        ctaLabel: 'Ýerli ugry hasapla',
      },
      terminal: {
        eyebrow: '03 / TERMINAL B-04 · HALKARA KONTEÝNER',
        title: '40ft ISO konteýnerler we halkara tranzit koridorlary',
        subtitle: 'Merkezi Aziýa, Eýran, Kawkaz, Türkiýe we Ýewropa ugurlary',
        description:
          'Türkmenbaşy Halkara Deňiz Portynda gümrük resmileşdirmesi, tranzit plombirlemesi, 20ft/40ft HC konteýnerlere ýüklemek hem-de temperatur režimli refrižerator gözegçiligi.',
        telemetryLabel: '40FT HC / REEFER · 8 ÝURT · 3–11 GÜN',
        ctaLabel: 'Halkara ugry hasapla',
      },
      sea: {
        eyebrow: '04 / AÇYK HAZAR · DEŇIZ FIDERI',
        title: 'Hazar fider liniýalary we okean portlaryna birikme',
        subtitle: 'Türkmenbaşy → Baku / Aktau / Astrahan → Stambul · Dubaý · Rotterdam · Şanhaý',
        description:
          'Hazar deňzi boýunça yzygiderli konteýner we Ro-Ro gämileri. Baku, Poti ýa-da Bender-Abbas üsti bilen dünýäniň esasy okean portlaryna bir bitewi konosament bilen gowşuryş.',
        telemetryLabel: '48 SAG FIDER · 98.4% SLA · RO-RO & LO-LO',
        ctaLabel: 'Deňiz ugruny hasapla',
      },
      command: {
        eyebrow: '05 / DOLANDYRYŞ KÖPRÜSI · HASAPLAÝJY',
        title: 'Ýüküňiziň takyk ugruny we bahasyny hasaplaň',
        subtitle: 'Awtomatiki koridor saýlawy, enjam maslahaty we deslapky USD bahasy',
        description:
          'Ugradyş we baryş nokadyny saýlaň — ulgam iň amatly port birikmesini, tranzit möhletini we takmynan baha aralygyny derrew hasaplar.',
        telemetryLabel: 'TAKTIKI TOR · 24/7 HASAPLAMA · DEMO REŽIM',
        ctaLabel: 'Ýüzlenme ibermek',
      },
    },
    scrollCue: 'Koridor boýunça aşak süýşüriň',
    railAriaLabel: 'Koridor tapgyrlarynyň ilerleýiş zolagy',
    fallbackNote:
      'WebGL ýa-da pes hereket režimi üçin 2D taktiki shema görkezilýär — ähli hasaplaýjy funksiýalary doly işleýär.',
    calculatorDarkTitle: 'Komanda köprüsi — Ugur we baha hasaplaýjysy',
    calculatorDarkSubtitle:
      'Türkmenbaşy we Aşgabat merkezleri üsti bilen ýerli, halkara ýa-da deňiz ugruny saýlaň.',
  },

  ru: {
    header: {
      brandSub: 'CASPIAN 3D CORRIDOR',
      actLabel: 'Акт',
      ctaCalculator: 'Калькулятор',
      navAriaLabel: 'Навигация по актам коридора',
      openMenu: 'Открыть меню',
      closeMenu: 'Закрыть меню',
    },
    acts: {
      orbit: {
        eyebrow: '01 / ОРБИТА · 40.02°N 52.95°E',
        title: 'От Каспия — к ключевым портам мира',
        subtitle: 'Порт Туркменбаши и Ашхабад в едином сквозном 3D-коридоре',
        description:
          'Мультимодальный контур, соединяющий внутренние магистрали Туркменистана, Средний коридор и каспийские фидеры под единым коносаментом. Прокручивайте вниз, чтобы пройти маршрут вместе с грузом.',
        telemetryLabel: '14+ ПОРТОВ · 16 АКТИВНЫХ ЛИНИЙ · 24/7 ДИСПЕТЧЕР',
        ctaLabel: 'Рассчитать маршрут',
      },
      highway: {
        eyebrow: '02 / МАГИСТРАЛЬ · ЛОКАЛЬНАЯ ДОСТАВКА',
        title: 'Ежедневные рейсы по всем пяти велаятам Туркменистана',
        subtitle: 'Ашхабад ↔ Туркменбаши ↔ Мары ↔ Туркменабат ↔ Дашогуз',
        description:
          'Автопоезда FTL и LTL с GPS-телеметрией и точным окном подачи. Бесшовная доставка со склада отправителя прямо к причалам порта Туркменбаши за 24–48 часов.',
        telemetryLabel: '24–48 Ч · 0.5–22 ТОННЫ · GPS-МОНИТОРИНГ',
        ctaLabel: 'Рассчитать локальный рейс',
      },
      terminal: {
        eyebrow: '03 / ТЕРМИНАЛ B-04 · МЕЖДУНАРОДНЫЙ КОНТЕЙНЕР',
        title: '40ft ISO-контейнеры и международные транзитные коридоры',
        subtitle: 'Центральная Азия, Иран, Кавказ, Турция и порты Европы',
        description:
          'Приёмка в Международном морском порту Туркменбаши, таможенная очистка, пломбировка 20ft/40ft HC контейнеров и рефрижераторный контроль на всём пути следования.',
        telemetryLabel: '40FT HC / REEFER · 8 СТРАН · 3–11 ДНЕЙ',
        ctaLabel: 'Рассчитать международный коридор',
      },
      sea: {
        eyebrow: '04 / ОТКРЫТЫЙ КАСПИЙ · МОРСКОЙ ФИДЕР',
        title: 'Каспийские фидерные линии и стыковка с океанскими портами',
        subtitle: 'Туркменбаши → Баку / Актау / Астрахань → Стамбул · Дубай · Роттердам · Шанхай',
        description:
          'Регулярные контейнерные и Ro-Ro отправки через Каспий с дальнейшей стыковкой в Баку, Поти и Бендер-Аббасе по сквозному коносаменту до финального порта назначения.',
        telemetryLabel: '48 Ч ФИДЕР · 98.4% SLA · RO-RO & LO-LO',
        ctaLabel: 'Рассчитать морской фрахт',
      },
      command: {
        eyebrow: '05 / КОМАНДНЫЙ МОСТИК · КАЛЬКУЛЯТОР',
        title: 'Рассчитайте маршрут, сроки и ориентировочный фрахт',
        subtitle: 'Автоподбор коридора, рекомендуемое оборудование и вилка стоимости в USD',
        description:
          'Выберите пункты отправления и назначения — система мгновенно построит оптимальную цепочку через порт Туркменбаши или сухопутный хаб Ашхабада.',
        telemetryLabel: 'ТАКТИЧЕСКАЯ СЕТКА · 24/7 РАСЧЁТ · DEMO-РЕЖИМ',
        ctaLabel: 'Оформить заявку',
      },
    },
    scrollCue: 'Прокрутите вниз для пролёта по коридору',
    railAriaLabel: 'Шкала прогресса по актам коридора',
    fallbackNote:
      'Отображается 2D-схема для режима пониженного движения или без WebGL — калькулятор и расчёт маршрутов работают полностью.',
    calculatorDarkTitle: 'Командный мостик — Калькулятор маршрута',
    calculatorDarkSubtitle:
      'Соберите локальную, международную или морскую перевозку через хабы Туркменбаши и Ашхабада.',
  },

  en: {
    header: {
      brandSub: 'CASPIAN 3D CORRIDOR',
      actLabel: 'Act',
      ctaCalculator: 'Calculator',
      navAriaLabel: 'Corridor acts navigation',
      openMenu: 'Open navigation menu',
      closeMenu: 'Close navigation menu',
    },
    acts: {
      orbit: {
        eyebrow: '01 / ORBIT · 40.02°N 52.95°E',
        title: 'From the Caspian Hub to Global Ports',
        subtitle: 'Turkmenbashi Seaport and Ashgabat linked in one continuous 3D corridor',
        description:
          'An integrated multimodal network uniting domestic Turkmenistan highways, Middle Corridor overland freight, and Caspian feeders under a single through bill of lading. Scroll down to fly the route with your cargo.',
        telemetryLabel: '14+ PORTS · 16 ACTIVE LANES · 24/7 DISPATCH',
        ctaLabel: 'Calculate Route',
      },
      highway: {
        eyebrow: '02 / HIGHWAY · DOMESTIC LINEHAUL',
        title: 'Daily trucking across all five provinces of Turkmenistan',
        subtitle: 'Ashgabat ↔ Turkmenbashi ↔ Mary ↔ Turkmenabat ↔ Dashoguz',
        description:
          'FTL and LTL highway fleets with live GPS telemetry and predictable dispatch windows. Seamless door-to-port delivery from shipper warehouse to Turkmenbashi berths in 24–48 hours.',
        telemetryLabel: '24–48H · 0.5–22 TONS · LIVE GPS',
        ctaLabel: 'Quote Local Freight',
      },
      terminal: {
        eyebrow: '03 / TERMINAL B-04 · INTERNATIONAL CONTAINER',
        title: '40ft ISO containers and cross-border transit corridors',
        subtitle: 'Central Asia, Iran, the Caucasus, Türkiye, and European gateways',
        description:
          'Gate-in at Turkmenbashi International Seaport, customs brokerage, transit sealing for 20ft/40ft HC containers, and active temperature-controlled reefer supervision.',
        telemetryLabel: '40FT HC / REEFER · 8 COUNTRIES · 3–11 DAYS',
        ctaLabel: 'Quote International Lane',
      },
      sea: {
        eyebrow: '04 / OPEN CASPIAN · MARITIME FEEDER',
        title: 'Caspian feeder sailings and global ocean connections',
        subtitle: 'Turkmenbashi → Baku / Aktau / Astrakhan → Istanbul · Dubai · Rotterdam · Shanghai',
        description:
          'Scheduled container and Ro-Ro vessels across the Caspian Sea with intermodal transfers via Baku, Poti, and Bandar Abbas onto mainline ocean services under one bill of lading.',
        telemetryLabel: '48H FEEDER · 98.4% SLA · RO-RO & LO-LO',
        ctaLabel: 'Quote Maritime Freight',
      },
      command: {
        eyebrow: '05 / COMMAND BRIDGE · FREIGHT CALCULATOR',
        title: 'Compute your optimal corridor, lead time, and freight range',
        subtitle: 'Auto-selected routing, equipment match, and indicative USD pricing',
        description:
          'Choose origin, destination, cargo profile, and tonnage to preview the recommended corridor chain via Turkmenbashi Port or the Ashgabat inland hub.',
        telemetryLabel: 'TACTICAL GRID · 24/7 ESTIMATE · DEMO MODE',
        ctaLabel: 'Submit Inquiry',
      },
    },
    scrollCue: 'Scroll down to fly through the corridor',
    railAriaLabel: 'Corridor acts progress rail',
    fallbackNote:
      'Displaying 2D tactical schematic for reduced motion or non-WebGL mode — route calculator and estimates remain fully active.',
    calculatorDarkTitle: 'Command Bridge — Route & Freight Calculator',
    calculatorDarkSubtitle:
      'Configure local, international, or maritime shipments via Turkmenbashi and Ashgabat hubs.',
  },
};

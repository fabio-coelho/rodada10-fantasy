/**
 * Motivo do desfalque em português. O provedor manda em inglês, quase sempre
 * como "<parte do corpo> Injury | Problems | Surgery"; o resto vai por nome.
 * O que não for reconhecido passa como veio, para não esconder informação.
 */

// Parte do corpo, já com a preposição ("no joelho", "na coxa").
const PARTES: Record<string, string> = {
  knee: 'no joelho',
  ankle: 'no tornozelo',
  hamstring: 'no posterior da coxa',
  thigh: 'na coxa',
  groin: 'na virilha',
  hip: 'no quadril',
  calf: 'na panturrilha',
  shin: 'na canela',
  foot: 'no pé',
  toe: 'no dedo do pé',
  heel: 'no calcanhar',
  leg: 'na perna',
  back: 'nas costas',
  shoulder: 'no ombro',
  arm: 'no braço',
  elbow: 'no cotovelo',
  wrist: 'no punho',
  hand: 'na mão',
  finger: 'no dedo',
  head: 'na cabeça',
  face: 'no rosto',
  nose: 'no nariz',
  eye: 'no olho',
  neck: 'no pescoço',
  rib: 'na costela',
  chest: 'no peito',
  abdominal: 'no abdômen',
  adductor: 'no adutor',
  achilles: 'no tendão de Aquiles',
  'achilles tendon': 'no tendão de Aquiles',
  meniscus: 'no menisco',
  ligament: 'no ligamento',
  'cruciate ligament': 'no ligamento cruzado',
  collarbone: 'na clavícula',
  metatarsal: 'no metatarso',
  pelvis: 'na pelve',
  'lower back': 'na lombar',
};

const FIXOS: Record<string, string> = {
  'muscle injury': 'Lesão muscular',
  'unknown injury': 'Lesão não informada',
  injury: 'Lesão',
  knock: 'Pancada',
  illness: 'Doença',
  virus: 'Virose',
  flu: 'Gripe',
  concussion: 'Concussão',
  fitness: 'Condição física',
  'lack of fitness': 'Falta de condição física',
  'cruciate ligament tear': 'Ruptura do ligamento cruzado',
  'achilles tendon rupture': 'Ruptura do tendão de Aquiles',
  'broken leg': 'Fratura na perna',
  'broken foot': 'Fratura no pé',
  'broken ankle': 'Fratura no tornozelo',
  'no eligibility': 'Sem condição de jogo',
  suspended: 'Suspenso',
  'yellow card suspension': 'Suspenso por cartões amarelos',
  'red card suspension': 'Suspenso por cartão vermelho',
  'indirect card suspension': 'Suspenso por dois amarelos no mesmo jogo',
  'direct red card suspension': 'Suspenso por cartão vermelho',
  'called up to national team': 'Convocado pela seleção',
  'national selection': 'Convocado pela seleção',
  'personal reasons': 'Motivos pessoais',
};

const FORMAS: Array<[RegExp, string]> = [
  [/^(.+) injury$/, 'Lesão'],
  [/^(.+) problems?$/, 'Problema'],
  [/^(.+) surgery$/, 'Cirurgia'],
  [/^(.+) strain$/, 'Estiramento'],
  [/^(.+) fracture$/, 'Fratura'],
  [/^broken (.+)$/, 'Fratura'],
];

export function traduzirMotivo(motivo: string): string {
  const chave = motivo.trim().toLowerCase();
  if (FIXOS[chave]) return FIXOS[chave];
  for (const [forma, palavra] of FORMAS) {
    const parte = PARTES[forma.exec(chave)?.[1] ?? ''];
    if (parte) return `${palavra} ${parte}`;
  }
  return motivo.trim();
}

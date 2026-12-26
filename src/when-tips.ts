import { getDaySky, skyPosition } from './sky';
import { moonDiameterDegrees, sunDiameterDegrees } from './sky-scene';
import { FRAME_FOCALS, angularDiameterDegrees, fieldOfView } from './sightline';
import { formatClock } from './time';
import type { WhenBody, WhenCandidate } from './when-search';

export interface WhenTipInput {
  body: WhenBody;
  candidate: WhenCandidate;
  lat: number;
  lng: number;
  elevationM: number;
  /** 경로 B: 작가→피사체 거리(m)입니다. */
  distanceM?: number | null;
  /** 경로 B: 피사체 높이(m)입니다. 모르면 사람 키를 씁니다. */
  subjectHeightM?: number | null;
  /** 경로 A: 촬영 당시 35mm 환산 초점거리입니다. */
  focalMm?: number | null;
  /** 경로 B: 지형 단면에서 능선이 시선을 가리는지입니다. */
  blocked?: boolean | null;
}

export interface WhenTips {
  lightLabel: string;
  light: string[];
  setup: string[];
  field: string[];
}

/** 후보 시각의 해 고도로 빛 상태를 고르고, 장비·현장 주의를 짧게 적습니다. */
export function whenTips(input: WhenTipInput): WhenTips {
  const at = input.candidate.peak;
  const sun = skyPosition('sun', at, input.lat, input.lng, input.elevationM);
  const day = getDaySky(input.lat, input.lng, input.elevationM, 0, at);
  const lightLabel = lightState(sun.altitude);
  const light: string[] = [];
  const riseSet = [day.sunrise ? `일출 ${formatClock(day.sunrise)}` : '', day.sunset ? `일몰 ${formatClock(day.sunset)}` : ''].filter(Boolean).join(' · ');
  light.push(`그 시각 해 고도 ${sun.altitude.toFixed(1)}° — ${lightLabel}.${riseSet ? ` 그날 ${riseSet}.` : ''}`);
  if (sun.altitude >= -4 && sun.altitude < 6) light.push('일출·일몰 전후의 부드러운 빛이라 피사체 윤곽과 하늘 색이 함께 살아납니다.');
  else if (sun.altitude >= -6 && sun.altitude < -4) light.push('블루아워라 하늘이 짙은 파랑입니다. 노출 시간이 몇 초까지 길어질 수 있습니다.');
  else if (sun.altitude < -18) light.push('완전한 야간입니다. 하늘이 가장 어둡고 별이 함께 보입니다.');
  else if (sun.altitude < -6) light.push('박명(어스름)이라 하늘이 빠르게 어두워집니다. 10분 단위로 노출을 다시 맞추세요.');
  else light.push('낮의 강한 빛이라 그림자가 짧고 대비가 큽니다.');

  const setup: string[] = [];
  const focal = input.focalMm ?? null;
  const needTripod = sun.altitude < -4 || (focal !== null && focal >= 200) || (input.body === 'moon' && sun.altitude < 0);
  setup.push(needTripod ? '삼각대가 필요합니다(어두운 시간대이거나 망원 촬영).' : '손으로 들고 찍어도 되지만, 정확한 구도를 맞추려면 삼각대를 권합니다.');
  if (input.body === 'sun') {
    setup.push('해를 마주 보는 역광입니다. 노출을 +1~+2EV 보정하거나 ±2EV로 3장 브래킷하고, 렌즈 후드로 플레어를 줄이세요. 해를 뷰파인더로 오래 보지 마세요.');
  } else if (sun.altitude < -6) {
    setup.push('밤의 달은 아주 밝습니다. 스팟 측광, ISO 100~400, 1/125초 안팎으로 달 표면이 하얗게 날아가지 않게 하세요.');
  } else {
    setup.push('해가 남아 있는 시간의 달은 하늘과 밝기 차이가 작아 평소 측광으로도 담깁니다.');
  }
  setup.push(lensTip(input));

  const field: string[] = ['촬영 당일 구름량, 특히 그 방향 지평선 근처의 낮은 구름과 연무를 미리 확인하세요.'];
  if (input.candidate.altitude < 5) field.push('대상 고도가 낮아 주변 산·건물·나무에 가리기 쉽습니다. 그 방향 시야를 현장에서 먼저 확인하세요.');
  if (input.blocked === true) field.push('지형 단면상 작가와 피사체 사이 능선이 시선을 가립니다. 자리를 조금 옮기거나 높은 곳을 찾으세요.');
  else if (input.blocked === false) field.push('지형 단면상 작가→피사체 시선은 트여 있습니다. 건물·나무는 지형 자료에 없으니 현장에서 확인하세요.');
  else field.push('주변 산·건물이 그 방향을 가리는지 현장에서 점검하세요.');
  field.push(`허용 시간은 ${formatClock(input.candidate.start)}–${formatClock(input.candidate.end)}입니다. 30분 먼저 도착해 구도를 잡아 두세요.`);
  return { lightLabel, light, setup, field };
}

export function lightState(sunAltitude: number): string {
  if (sunAltitude >= 6) return '낮';
  if (sunAltitude >= -4) return '황금시간';
  if (sunAltitude >= -6) return '블루아워';
  if (sunAltitude >= -18) return '박명';
  return '완전한 야간';
}

/** 풀프레임 세로 24mm 기준으로, 대상 원반이 화면 높이의 약 1/8이 되는 초점거리를 고릅니다. */
function lensTip(input: WhenTipInput): string {
  const at = input.candidate.peak;
  const diskDeg =
    input.body === 'sun' ? sunDiameterDegrees(at, input.lat, input.lng, input.elevationM) : moonDiameterDegrees(at, input.lat, input.lng, input.elevationM);
  const name = input.body === 'sun' ? '해' : '달';
  if (input.focalMm && input.focalMm > 0) {
    const vFov = fieldOfView(input.focalMm, 24);
    const share = vFov > 0 ? (diskDeg / vFov) * 100 : 0;
    return `찍은 화각(약 ${Math.round(input.focalMm)}mm 환산)에서 ${name}은 화면 높이의 ${share.toFixed(1)}%로 작게 보입니다. 크게 담으려면 ${suggestFocal(diskDeg * 8)}mm 이상 망원을 권합니다.`;
  }
  if (input.distanceM && input.distanceM > 0) {
    const heightM = input.subjectHeightM && input.subjectHeightM > 0 ? input.subjectHeightM : 1.7;
    const subjectDeg = angularDiameterDegrees(heightM, input.distanceM);
    const ratio = subjectDeg > 0 ? diskDeg / subjectDeg : 0;
    const frameDeg = Math.max(subjectDeg, diskDeg) * 3;
    const focal = suggestFocal(frameDeg);
    const km = input.distanceM >= 1000 ? `${(input.distanceM / 1000).toFixed(1)}km` : `${Math.round(input.distanceM)}m`;
    return `거리 ${km}에서 피사체(높이 ${heightM}m)는 ${subjectDeg.toFixed(2)}°, ${name}은 ${diskDeg.toFixed(2)}°라 ${name}이 피사체의 ${ratio.toFixed(1)}배로 보입니다. 둘을 함께 크게 담으려면 약 ${focal}mm(풀프레임 기준)를 권합니다.`;
  }
  return `${name} 지름은 약 ${diskDeg.toFixed(2)}°입니다. 크게 담으려면 ${suggestFocal(diskDeg * 8)}mm 이상 망원을 권합니다.`;
}

function suggestFocal(frameHeightDeg: number): number {
  if (!(frameHeightDeg > 0)) return 200;
  const ideal = 12 / Math.tan(((frameHeightDeg / 2) * Math.PI) / 180);
  const preset = [...FRAME_FOCALS].reverse().find((mm) => mm <= ideal);
  return preset ?? FRAME_FOCALS[0];
}

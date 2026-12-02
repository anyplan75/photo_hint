import { useEffect, useState } from 'react';
import { firebaseServices } from './firebase-app';
import { deleteUserPlace, listenUserPlaces, saveUserPlace, uploadNewLocalPlaces } from './place-sync';
import {
  addShootPoint,
  loadAllShootPoints,
  removeShootPoint,
  writeShootPointMirror,
  type ShootPoint,
} from './shoot-points';

export type SyncMode = 'local' | 'syncing' | 'synced' | 'error';

/**
 * 로그인 중이면 계정의 모든 촬영 지점을 맞춥니다.
 * 로그아웃 중이면 이 브라우저 목록만 다룹니다.
 * 지도·점수 목록은 호출하는 쪽에서 지역으로 걸러 쓰고, 내 자리는 전체를 보여 줍니다.
 */
export function useSyncedShootPoints(region: string, uid: string | null, sessionReady: boolean, enabled = true) {
  const [points, setPoints] = useState<ShootPoint[]>([]);
  const [mode, setMode] = useState<SyncMode>('local');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !sessionReady) return;
    if (!uid) {
      setPoints(loadAllShootPoints());
      setMode('local');
      setError(null);
      return;
    }
    const services = firebaseServices();
    if (!services) {
      setPoints(loadAllShootPoints());
      setMode('local');
      return;
    }
    let stop = () => {};
    let cancelled = false;
    setMode('syncing');
    setError(null);
    void (async () => {
      try {
        await uploadNewLocalPlaces(services.db, uid);
        if (cancelled) return;
        stop = listenUserPlaces(
          services.db,
          uid,
          (all) => {
            writeShootPointMirror(all);
            setPoints(all);
            setMode('synced');
            setError(null);
          },
          () => {
            setMode('error');
            setError('계정에 저장된 장소를 불러오지 못했습니다.');
          },
        );
      } catch {
        if (cancelled) return;
        setMode('error');
        setError('계정에 장소를 올리지 못했습니다. 이 브라우저의 복사본은 계정을 덮어쓰지 않습니다.');
      }
    })();
    return () => {
      cancelled = true;
      stop();
    };
  }, [uid, sessionReady, enabled]);

  async function addPoint(point: ShootPoint): Promise<void> {
    if (!uid) {
      addShootPoint(point);
      setPoints(loadAllShootPoints());
      return;
    }
    const services = firebaseServices();
    if (!services) {
      addShootPoint(point);
      setPoints(loadAllShootPoints());
      return;
    }
    await saveUserPlace(services.db, uid, point);
  }

  async function removePoint(id: string): Promise<void> {
    if (!uid) {
      removeShootPoint(region, id);
      setPoints(loadAllShootPoints());
      return;
    }
    const services = firebaseServices();
    if (!services) {
      removeShootPoint(region, id);
      setPoints(loadAllShootPoints());
      return;
    }
    await deleteUserPlace(services.db, uid, id);
  }

  return { points, mode, error, addPoint, removePoint };
}

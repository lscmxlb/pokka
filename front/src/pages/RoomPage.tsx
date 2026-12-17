import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import type { GameType, RoomSummary } from '@poker/protocol';
import { api } from '../lib/api';
import { TablePage } from './TablePage';
import { BlackjackPage } from './BlackjackPage';

export function RoomPage() {
  const params = useParams();
  const roomId = (params.roomId ?? '').toUpperCase();
  const [gameType, setGameType] = useState<GameType | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setGameType(null);
    setFailed(false);
    api<{ room: RoomSummary }>(`/rooms/${roomId}`)
      .then((res) => {
        if (cancelled) return;
        setGameType(res.room.gameType ?? 'holdem');
      })
      .catch(() => {
        if (cancelled) return;
        setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [roomId]);

  if (failed) return <TablePage />;
  if (!gameType) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="panel px-6 py-5 text-sm text-[var(--text-1)]">正在加载牌桌信息…</div>
      </div>
    );
  }
  return gameType === 'blackjack' ? <BlackjackPage /> : <TablePage />;
}

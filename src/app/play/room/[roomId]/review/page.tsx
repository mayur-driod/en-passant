'use client';

import { useEffect, useState } from 'react';
import { SharedReviewView } from '@/features/play/SharedReview';

export default function SharedReviewPage({ params }: { params: Promise<{ roomId: string }> }) {
  const [roomId, setRoomId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void params.then((value) => {
      if (!active) return;
      try {
        setRoomId(decodeURIComponent(value.roomId));
      } catch {
        setRoomId(value.roomId);
      }
    });
    return () => {
      active = false;
    };
  }, [params]);

  if (!roomId) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
        <div className="skeleton h-9 w-56 rounded-lg" />
      </div>
    );
  }
  return <SharedReviewView roomId={roomId} />;
}

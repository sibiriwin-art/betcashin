import React from 'react';

interface TokenRainProps {
  burstKey: number;
}

const TOKENS = Array.from({ length: 24 }, (_, idx) => ({
  id: idx,
  left: ((idx * 37) % 94) + 3,
  delay: ((idx * 13) % 70) / 100,
  size: idx % 3 === 0 ? 22 : 18,
}));

export const TokenRain: React.FC<TokenRainProps> = ({ burstKey }) => {
  if (burstKey === 0) return null;

  return (
    <div
      key={burstKey}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-40 overflow-hidden"
    >
      {TOKENS.map((t) => (
        <span
          key={t.id}
          className="animate-token-fall absolute -top-8 rounded-full border-2 border-dashed border-[#FFF7D6]/80 bg-[#E2B857] shadow-md"
          style={{
            left: `${t.left}vw`,
            width: `${t.size}px`,
            height: `${t.size}px`,
            animationDelay: `${t.delay}s`,
          }}
        />
      ))}
    </div>
  );
};

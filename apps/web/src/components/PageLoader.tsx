import React, { Suspense, lazy } from 'react';

const DotLottieReact = lazy(() =>
  import('@lottiefiles/dotlottie-react').then((m) => ({ default: m.DotLottieReact }))
);

interface PageLoaderProps {
  message?: string;
  size?: number;
}

export default function PageLoader({ message, size = 220 }: PageLoaderProps) {
  return (
    <div className="flex flex-col items-center justify-center min-h-[60dvh] h-full w-full p-6">
      <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
        <div className="absolute h-10 w-10 rounded-full border-2 border-maroon/20 border-t-maroon animate-spin" />
        <Suspense fallback={null}>
          <DotLottieReact
            src="/food-carousel.lottie"
            loop
            autoplay
            style={{ width: size, height: size, position: 'relative', zIndex: 1 }}
          />
        </Suspense>
      </div>
      <p className="text-gray-500 text-sm font-semibold mt-2">
        {message || 'Loading…'}
      </p>
    </div>
  );
}

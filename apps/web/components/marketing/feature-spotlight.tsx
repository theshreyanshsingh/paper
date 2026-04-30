import Image from 'next/image';
import { MotionSection } from '@/components/marketing/motion-section';
import { mktContainer, mktKickerPill, mktSerifTitle } from '@/lib/marketing';

type Props = {
  kicker: string;
  title: string;
  body: string;
  align: 'left' | 'right';
  /** Public path under `/public`, e.g. `/marketing/landing-features/1.png` */
  imageSrc: string;
  imageAlt: string;
  imagePriority?: boolean;
  /**
   * Some screenshots include large top margins in the PNG; raising reframes crop so UI sits higher in the frame.
   */
  imageRaise?: boolean;
};

export function FeatureSpotlight({
  kicker,
  title,
  body,
  align,
  imageSrc,
  imageAlt,
  imagePriority,
  imageRaise,
}: Props) {
  const imageClasses = imageRaise
    ? 'origin-top object-cover object-[center_36%] scale-[1.15] -translate-y-[11%]'
    : 'object-cover object-[center_10%]';

  return (
    <MotionSection className="bg-white">
      <div
        className={`${mktContainer} flex flex-col gap-5 py-10 sm:gap-6 sm:py-12 md:flex-row md:items-start md:gap-8 md:py-14 lg:gap-10 ${
          align === 'right' ? 'md:flex-row-reverse' : ''
        }`}
      >
        <div className="min-w-0 shrink-0 md:w-[min(100%,26rem)] lg:w-[min(100%,28rem)]">
          <p className={mktKickerPill}>{kicker}</p>
          <h2 className={`${mktSerifTitle} text-2xl sm:text-3xl`}>{title}</h2>
          <p className="mt-3 font-sans text-sm leading-relaxed text-neutral-800 sm:mt-4">{body}</p>
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative aspect-[16/10] w-full overflow-hidden rounded-2xl border border-neutral-300 bg-neutral-100 shadow-[0_1px_2px_rgba(15,23,42,0.06)] sm:aspect-[16/9] sm:rounded-3xl">
            <Image
              src={imageSrc}
              alt={imageAlt}
              fill
              sizes="(max-width: 640px) 100vw, (max-width: 1024px) 92vw, 640px"
              className={imageClasses}
              priority={imagePriority}
            />
          </div>
        </div>
      </div>
    </MotionSection>
  );
}

import React from 'react';
import './BookingProgress.css';

const DEFAULT_STEPS = ['Pilih', 'Butiran', 'Semakan', 'Bayaran', 'Selesai'];

const BookingProgress = ({ currentStep, steps = DEFAULT_STEPS }) => (
  <nav
    className="booking-progress"
    aria-label="Kemajuan tempahan"
    style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
  >
    {steps.map((label, index) => {
      const step = index + 1;
      const isComplete = step < currentStep;
      const isCurrent = step === currentStep;

      return (
        <div
          key={label}
          className={`booking-progress-step${isCurrent ? ' current' : ''}${isComplete ? ' complete' : ''}`}
          aria-current={isCurrent ? 'step' : undefined}
        >
          <span className="booking-progress-number">{isComplete ? '✓' : step}</span>
          <span className="booking-progress-label">{label}</span>
        </div>
      );
    })}
  </nav>
);

export default BookingProgress;

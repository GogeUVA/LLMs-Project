import { useEffect, useState } from "react";
import OrbitCarousel from "./OrbitCarousel";
import MorphingPhrase from "./MorphingPhrase";

const phrases = ["your day", "your goals", "your tastes"];

export default function Landing() {
  const [phrase, setPhrase] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(
    () =>
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
  );

  useEffect(() => {
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!preference) return;
    const update = (event: MediaQueryListEvent) =>
      setReducedMotion(event.matches);
    preference.addEventListener("change", update);
    return () => preference.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (reducedMotion) return;
    const timer = window.setInterval(
      () => setPhrase((current) => (current + 1) % phrases.length),
      3600,
    );
    return () => window.clearInterval(timer);
  }, [reducedMotion]);

  return (
    <div className="landing">
      <section className="landing-hero" aria-labelledby="landing-title">
        <OrbitCarousel paused={reducedMotion}>
          <p className="landing-eyebrow" data-orbit-clear>
            Made for life at UVA
          </p>
          <h1
            id="landing-title"
            aria-label="Find meals for your day on Grounds."
          >
            <span
              className="hero-reservation"
              aria-hidden="true"
              data-orbit-clear
            >
              <span className="hero-leading">Find meals for</span>{" "}
              <span>your tastes</span>{" "}
              <span className="hero-trailing">on Grounds.</span>
            </span>
            <span className="hero-visual" aria-hidden="true">
              <span>
                <span className="hero-leading">Find meals for</span>{" "}
                <MorphingPhrase word={phrases[phrase]} paused={reducedMotion} />{" "}
                <span className="hero-trailing">on Grounds.</span>
              </span>
            </span>
          </h1>
          <p className="landing-description" data-orbit-clear>
            AI for smarter dining on Grounds. Discover meals, track nutrition,
            and find options tailored to you.
          </p>
          <a className="landing-primary" href="#signup" data-orbit-clear>
            Get Started for Free
          </a>
        </OrbitCarousel>
      </section>

      <section className="landing-balance" aria-labelledby="balance-title">
        <div className="balance-statement">
          <p className="landing-eyebrow">More than a meal decision</p>
          <h2 id="balance-title">
            Your food.
            <br />
            Your needs.
            <br />
            <span>Your way.</span>
          </h2>
        </div>
        <div className="balance-details">
          <div>
            <h3>A conversation, with context.</h3>
            <p>
              Ask for meal ideas and add what matters to you. Saved allergies
              and dietary requirements help shape your request.
            </p>
          </div>
          <div>
            <h3>A clearer picture of your day.</h3>
            <p>
              Set calorie and nutrient targets, search for foods, and record
              portions in your diary. Update your goals as your needs change.
            </p>
          </div>
          <a className="landing-secondary" href="#signup">
            Make it yours
          </a>
        </div>
      </section>
      <footer className="landing-footer">
        <a className="wordmark" href="#home">
          Hoos Eating
        </a>
        <p>Food and nutrition for life on Grounds.</p>
      </footer>
    </div>
  );
}

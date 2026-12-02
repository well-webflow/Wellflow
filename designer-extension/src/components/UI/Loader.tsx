export default function Loader() {
  return (
    <div className="w-screen h-screen fixed z-50 flex flex-row items-center justify-center">
      <div className="absolute w-full h-full bg-black opacity-75"></div>
      {/* The rings and their animation come from .loader-rings in index.css, so nothing is
          styled at runtime. role=status names the overlay for screen readers. */}
      <div className="loader-rings opacity-75" role="status" aria-label="Loading">
        <span />
        <span />
      </div>
    </div>
  );
}

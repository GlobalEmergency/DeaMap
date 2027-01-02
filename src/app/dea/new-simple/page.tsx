"use client";

import {
  MapPin,
  Navigation,
  Camera,
  ChevronDown,
  ChevronUp,
  X,
  Loader2,
  ArrowLeft,
  ArrowRight,
  Clock,
  Info,
  ExternalLink,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect, useCallback, useRef } from "react";
import toast from "react-hot-toast";

import { useAuth } from "@/contexts/AuthContext";
import { useAnalytics } from "@/hooks/useAnalytics";
import { useDeaImages } from "@/hooks/useDeaImages";
import { useGeolocation } from "@/hooks/useGeolocation";
import type { AddressData } from "@/hooks/useGeolocation";
import { buildAedPayload } from "@/lib/build-aed-payload";
import { clearDraft, saveDraft, takeDraft } from "@/lib/form-draft";
import { RETURN_MARK } from "@/lib/return-path";
import { isSignedInAs, SendError, sendDea, submissionAttempt } from "@/lib/send-dea";
import type { Submission } from "@/lib/send-dea";

// Dynamic import to avoid SSR issues with Leaflet
const LocationPickerMap = dynamic(() => import("@/components/LocationPickerMap"), {
  ssr: false,
  loading: () => (
    <div className="h-[300px] flex items-center justify-center bg-gray-50 rounded-xl">
      <div className="text-center">
        <MapPin className="w-8 h-8 animate-pulse mx-auto text-emerald-600 mb-2" />
        <p className="text-gray-500 text-sm">Cargando mapa...</p>
      </div>
    </div>
  ),
});

type Step = 1 | 2;

/** "saving" is the point of no return: the AED itself is on its way */
type Sending = "no" | "photos" | "saving";

export default function NewSimpleDeaPage() {
  const router = useRouter();
  const { user, loading: authLoading, refreshUser } = useAuth();
  const { trackFormStart, trackFormFieldFocus, trackFormSubmit, trackButtonClick, trackModalOpen } =
    useAnalytics();

  const [step, setStep] = useState<Step>(1);
  const [sending, setSending] = useState<Sending>("no");
  const loading = sending !== "no";
  const [submitError, setSubmitError] = useState<string | null>(null);
  const submitErrorRef = useRef<globalThis.HTMLParagraphElement>(null);
  const submission = useRef<Submission | null>(null);
  const cancel = useRef<AbortController | null>(null);
  const sessionExpiredRef = useRef<globalThis.HTMLDivElement>(null);
  const successRef = useRef<globalThis.HTMLDivElement>(null);
  const mounted = useRef(true);
  const [error, setError] = useState<string | null>(null);
  const [showSuccess, setShowSuccess] = useState(false);
  const [photoResult, setPhotoResult] = useState({
    saved: 0,
    failed: 0,
    unsure: 0,
    unprepared: 0,
  });
  const [sessionExpired, setSessionExpired] = useState(false);
  // An attempt got no answer, so the AED may be there: nothing may say it was not
  // sent until a confirmation arrives. `by`: who sent it, null without a session
  const [maybeSent, setMaybeSent] = useState<{ by: string | null } | null>(null);
  const [formStarted, setFormStarted] = useState(false);
  const [showExtraDetails, setShowExtraDetails] = useState(false);

  // Form state
  const [formData, setFormData] = useState({
    latitude: "",
    longitude: "",
    street: "",
    number: "",
    city: "",
    postalCode: "",
    country: "España",
    name: "",
    establishmentType: "",
    observations: "",
    accessDescription: "",
    floor: "",
    specificLocation: "",
    scheduleDescription: "",
  });

  // ── Hooks ─────────────────────────────────────────────────────

  const handlePositionObtained = useCallback((lat: number, lng: number) => {
    setFormData((prev) => ({
      ...prev,
      latitude: lat.toFixed(6),
      longitude: lng.toFixed(6),
    }));
  }, []);

  const handleAddressObtained = useCallback((address: AddressData) => {
    setFormData((prev) => ({
      ...prev,
      street: address.street || prev.street,
      number: address.number || prev.number,
      city: address.city || prev.city,
      postalCode: address.postalCode || prev.postalCode,
      country: address.country || prev.country,
    }));
  }, []);

  const {
    geolocating,
    reverseGeocoding,
    error: geoError,
    requestPosition,
    reverseGeocode,
  } = useGeolocation(handlePositionObtained, handleAddressObtained);

  const {
    images,
    preparing,
    rejected,
    fileInputRef,
    canAddMore,
    openFilePicker,
    handleFileSelect,
    removeImage,
    uploadAll,
  } = useDeaImages();

  // The draft only comes back on the return from signing in. Any other visit drops it.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(RETURN_MARK)) {
      clearDraft();
      return;
    }
    url.searchParams.delete(RETURN_MARK);
    window.history.replaceState(null, "", url);

    const draft = takeDraft();
    if (!draft) return;
    setFormData((prev) => ({ ...prev, ...draft.formData }));
    setStep(draft.step);
    if (draft.unconfirmed) {
      const { by, key } = draft.unconfirmed;
      submission.current = { key, photos: [] };
      setMaybeSent({ by });
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Reloading or closing the tab while sending asks for confirmation
  useEffect(() => {
    if (!loading) return;
    const warn = (e: globalThis.BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [loading]);

  useEffect(() => {
    if (submitError) submitErrorRef.current?.focus();
  }, [submitError]);

  // `user`: losing the session shrinks the photo section and moves the notice under
  // the header, so it has to be brought back into view
  useEffect(() => {
    if (!sessionExpired) return;
    sessionExpiredRef.current?.focus();
    sessionExpiredRef.current?.scrollIntoView?.({ block: "center" });
  }, [sessionExpired, user]);

  useEffect(() => {
    if (showSuccess) successRef.current?.focus();
  }, [showSuccess]);

  // Propagate geolocation errors to main error state
  useEffect(() => {
    if (geoError) setError(geoError);
  }, [geoError]);

  // Track form start on first interaction
  useEffect(() => {
    if (!formStarted && (formData.name || formData.street || formData.latitude)) {
      trackFormStart("add_dea_simple_v2");
      setFormStarted(true);
    }
  }, [formData, formStarted, trackFormStart]);

  // ── Handlers ──────────────────────────────────────────────────

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleFieldFocus = (fieldName: string) => {
    trackFormFieldFocus("add_dea_simple_v2", fieldName);
  };

  const handleGeolocate = () => {
    setError(null);
    trackButtonClick("geolocate", "step_1_location");
    requestPosition();
  };

  const handleLocationChange = async (lat: number, lng: number) => {
    handlePositionObtained(lat, lng);
    await reverseGeocode(lat, lng);
  };

  const keepDraft = () =>
    saveDraft({
      formData,
      step,
      // Never a photo address: the key and who used it are enough
      unconfirmed: maybeSent ? { by: maybeSent.by, key: submission.current?.key } : undefined,
    });

  const handleSubmit = async () => {
    setSending("photos");
    setError(null);
    setSubmitError(null);
    setSessionExpired(false);

    // Next cannot hold a navigation (the menu, the back button of the browser):
    // leaving while the photos go up means not sending, and saying so
    const left = () => !mounted.current;
    const sender = user?.id ?? null;
    const earlier = !!maybeSent;
    cancel.current = new AbortController();
    const { signal } = cancel.current;

    try {
      // Photos need a session (presigned URLs, directly to storage)
      let uploadedImages: { original_url: string; type: string; order: number }[] = [];
      let failed = 0;

      if (user && images.length > 0) {
        const result = await uploadAll(left, signal);
        if (!left() && !signal.aborted && result.sessionExpired) {
          setSessionExpired(true);
          await refreshUser();
          return;
        }
        uploadedImages = result.uploaded;
        failed = result.failedCount;
      }

      // A retry without the session it was sent with would not be recognised. With
      // every photo up already, nothing else would notice that it is gone
      const by = maybeSent?.by;
      if (by && (authLoading || by === sender) && !(await isSignedInAs(by))) {
        if (!left() && !signal.aborted) {
          setSessionExpired(true);
          await refreshUser();
          return;
        }
      }

      if (left()) {
        toast.error(
          earlier
            ? "Has salido antes de que terminara el reintento. No sabemos si el envío anterior llegó."
            : "Has salido antes de que terminara: el DEA no se ha enviado."
        );
        return;
      }
      if (signal.aborted) {
        if (earlier) {
          toast.error("Has cancelado el reintento. No sabemos si el envío anterior llegó.");
        } else toast.success("Envío cancelado: el DEA no se ha enviado.");
        return;
      }
      setSending("saving");

      // The photos are not part of what identifies a submission: one that failed
      // the first time must not turn the retry into a second AED
      const attempt = submissionAttempt(
        submission.current,
        JSON.stringify(buildAedPayload(formData)),
        uploadedImages.map((image) => image.original_url)
      );
      submission.current = attempt;
      const { replay } = await sendDea(
        { ...buildAedPayload(formData, uploadedImages), submission_id: attempt.key },
        earlier
      );
      setMaybeSent(null);

      // The server only confirms a retry: which photos arrived is known here, and
      // only for those that every attempt carried
      const saved = replay ? attempt.photos.length : uploadedImages.length;
      const unsure = uploadedImages.length - saved;
      trackFormSubmit("add_dea_simple_v2", true);

      if (left()) {
        const incomplete =
          failed + unsure + rejected > 0 ? " Alguna foto no se ha podido incluir." : "";
        toast.success(`El DEA se ha enviado y está pendiente de verificación.${incomplete}`);
        return;
      }
      setPhotoResult({ saved, failed, unsure, unprepared: user ? rejected : 0 });
      trackModalOpen("dea_success");
      setShowSuccess(true);
    } catch (err) {
      if (err instanceof SendError && err.unconfirmed) {
        setMaybeSent((first) => first ?? { by: sender });
      }
      const message =
        err instanceof SendError
          ? err.message
          : earlier
            ? "Este intento no se ha podido completar. Puede que el envío anterior sí llegara."
            : "No se ha podido enviar el DEA. Inténtalo de nuevo.";
      trackFormSubmit("add_dea_simple_v2", false, message);
      if (left()) toast.error(message);
      else setSubmitError(message);
    } finally {
      setSending("no");
    }
  };

  const handleSuccessClose = () => {
    trackButtonClick("back_to_map", "dea_success_modal");
    setShowSuccess(false);
    router.push("/");
  };

  // ── Derived state ─────────────────────────────────────────────

  const hasCoords = !!(formData.latitude && formData.longitude);
  const hasAddress = !!(formData.street && formData.city);
  const canProceedToStep2 = hasCoords || hasAddress;
  const canSubmit = formData.name.trim().length >= 2;
  const sender = user?.id ?? null;
  const otherSender = !!maybeSent && !authLoading && maybeSent.by !== sender;

  // ── Render ────────────────────────────────────────────────────

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-lg mx-auto px-4 py-3 flex items-center gap-3">
          <button
            aria-label="Volver"
            disabled={loading}
            onClick={() => {
              if (step === 2) setStep(1);
              else router.push("/");
            }}
            className="p-1.5 rounded-lg hover:bg-gray-100 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ArrowLeft className="w-5 h-5 text-gray-600" />
          </button>
          <div className="flex-1">
            <h1 className="text-lg font-semibold text-gray-900">Agregar DEA</h1>
            <p className="text-xs text-gray-500">
              Paso {step} de 2 &mdash; {step === 1 ? "Ubicación" : "Detalles"}
            </p>
          </div>
          <div className="flex gap-1.5">
            <div
              className={`h-1.5 w-8 rounded-full transition-colors ${step >= 1 ? "bg-emerald-500" : "bg-gray-200"}`}
            />
            <div
              className={`h-1.5 w-8 rounded-full transition-colors ${step >= 2 ? "bg-emerald-500" : "bg-gray-200"}`}
            />
          </div>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-4 py-6">
        {error && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm flex items-start gap-2">
            <Info className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* ── STEP 1: Location ─────────────────────────────── */}
        {step === 1 && (
          <div className="space-y-5">
            <div className="text-center mb-2">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-emerald-100 mb-3">
                <MapPin className="w-6 h-6 text-emerald-600" />
              </div>
              <h2 className="text-xl font-bold text-gray-900">¿Dónde está el DEA?</h2>
              <p className="text-sm text-gray-500 mt-1">
                Usa tu ubicación actual o marca el punto en el mapa
              </p>
            </div>

            <button
              type="button"
              onClick={handleGeolocate}
              disabled={geolocating}
              className="w-full flex items-center justify-center gap-2 px-4 py-3.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white rounded-xl font-medium transition-colors shadow-sm"
            >
              {geolocating ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  Obteniendo ubicación...
                </>
              ) : (
                <>
                  <Navigation className="w-5 h-5" />
                  Usar mi ubicación actual
                </>
              )}
            </button>

            {reverseGeocoding && (
              <p className="text-center text-xs text-gray-400">Obteniendo dirección...</p>
            )}

            <div className="rounded-xl overflow-hidden border border-gray-200 shadow-sm">
              <LocationPickerMap
                latitude={formData.latitude ? parseFloat(formData.latitude) : 0}
                longitude={formData.longitude ? parseFloat(formData.longitude) : 0}
                onLocationChange={handleLocationChange}
              />
            </div>

            {hasCoords && (
              <p className="text-center text-xs text-gray-400">
                Coordenadas: {formData.latitude}, {formData.longitude}
              </p>
            )}

            {/* Address fields */}
            <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
              <h3 className="text-sm font-semibold text-gray-700 flex items-center gap-2">
                <MapPin className="w-4 h-4" />
                Dirección
                {reverseGeocoding && <Loader2 className="w-3 h-3 animate-spin text-gray-400" />}
              </h3>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs text-gray-500 mb-1">Calle</label>
                  <input
                    type="text"
                    name="street"
                    value={formData.street}
                    onChange={handleChange}
                    onFocus={() => handleFieldFocus("street")}
                    placeholder="Ej: Calle Mayor"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition-shadow"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-1">Nº</label>
                  <input
                    type="text"
                    name="number"
                    value={formData.number}
                    onChange={handleChange}
                    onFocus={() => handleFieldFocus("number")}
                    placeholder="23"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition-shadow"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-gray-500 mb-1">Población</label>
                  <input
                    type="text"
                    name="city"
                    value={formData.city}
                    onChange={handleChange}
                    onFocus={() => handleFieldFocus("city")}
                    placeholder="Madrid"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition-shadow"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-1">C.P.</label>
                  <input
                    type="text"
                    name="postalCode"
                    value={formData.postalCode}
                    onChange={handleChange}
                    onFocus={() => handleFieldFocus("postalCode")}
                    placeholder="28001"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition-shadow"
                  />
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                trackButtonClick("next_step", "step_1_location");
                setStep(2);
              }}
              disabled={!canProceedToStep2}
              className="w-full flex items-center justify-center gap-2 px-4 py-3.5 bg-gray-900 hover:bg-gray-800 disabled:bg-gray-300 disabled:cursor-not-allowed text-white rounded-xl font-medium transition-colors"
            >
              Continuar
              <ArrowRight className="w-4 h-4" />
            </button>

            {!canProceedToStep2 && (
              <p className="text-center text-xs text-gray-400">
                Marca un punto en el mapa o escribe al menos la calle y población
              </p>
            )}
          </div>
        )}

        {/* ── STEP 2: Details ──────────────────────────────── */}
        {step === 2 && (
          <div className="space-y-5">
            <div className="text-center mb-2">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-blue-100 mb-3">
                <Info className="w-6 h-6 text-blue-600" />
              </div>
              <h2 className="text-xl font-bold text-gray-900">Cuéntanos sobre el DEA</h2>
              <p className="text-sm text-gray-500 mt-1">
                Cuantos más datos aportes, más fácil será verificarlo
              </p>
            </div>

            {/* Name & type */}
            <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Nombre o descripción del lugar *
                </label>
                <input
                  type="text"
                  name="name"
                  value={formData.name}
                  onChange={handleChange}
                  onFocus={() => handleFieldFocus("name")}
                  required
                  placeholder="Ej: Farmacia López, Centro deportivo municipal..."
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition-shadow"
                />
                <p className="text-xs text-gray-400 mt-1">
                  Nombre del lugar donde está instalado el DEA
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Tipo de lugar
                </label>
                <select
                  name="establishmentType"
                  value={formData.establishmentType}
                  onChange={handleChange}
                  onFocus={() => handleFieldFocus("establishmentType")}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition-shadow bg-white"
                >
                  <option value="">Selecciona (opcional)</option>
                  <option value="Farmacia">Farmacia</option>
                  <option value="Centro de salud">Centro de salud</option>
                  <option value="Centro deportivo">Centro deportivo</option>
                  <option value="Centro educativo">Centro educativo</option>
                  <option value="Edificio público">Edificio público</option>
                  <option value="Centro comercial">Centro comercial</option>
                  <option value="Estación de transporte">Estación de transporte</option>
                  <option value="Hotel / alojamiento">Hotel / alojamiento</option>
                  <option value="Empresa privada">Empresa privada</option>
                  <option value="Vía pública">Vía pública</option>
                  <option value="Otro">Otro</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Observaciones
                </label>
                <textarea
                  name="observations"
                  value={formData.observations}
                  onChange={handleChange}
                  onFocus={() => handleFieldFocus("observations")}
                  rows={3}
                  placeholder="Cualquier información útil: dónde se ve, si tiene cartel, si está accesible..."
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition-shadow resize-none"
                />
              </div>
            </div>

            {/* Photos */}
            <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-gray-700 flex items-center gap-2">
                  <Camera className="w-4 h-4" />
                  Fotos del DEA
                </h3>
                {user && <span className="text-xs text-gray-400">{images.length}/5</span>}
              </div>

              {!user && !authLoading && (
                <p className="text-sm text-gray-600">
                  Para añadir fotos hay que{" "}
                  <Link
                    href="/login?volver=/dea/new-simple"
                    onClick={keepDraft}
                    className="text-emerald-700 font-medium underline"
                  >
                    Iniciar sesión
                  </Link>{" "}
                  (si no tienes cuenta, puedes crearla desde ahí). También puedes enviar el DEA sin
                  foto.
                </p>
              )}

              {user && (
                <>
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 space-y-2">
                    <p className="font-semibold">
                      Las fotos ayudan a quien necesite encontrar el DEA en una emergencia:
                    </p>
                    <ul className="list-disc list-inside space-y-1 text-emerald-700">
                      <li>
                        <strong>Entrada al edificio</strong> — fachada o acceso desde la calle
                      </li>
                      <li>
                        <strong>Interior con el DEA visible</strong> — dónde está exactamente dentro
                      </li>
                      <li>Señalización, carteles o indicaciones si las hay</li>
                    </ul>
                    <a
                      href="/dea/example-verified"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-emerald-600 hover:text-emerald-700 font-medium underline underline-offset-2"
                      onClick={() => trackButtonClick("view_example_dea", "photos_section")}
                    >
                      <ExternalLink className="w-3 h-3" />
                      Ver un ejemplo de DEA bien documentado
                    </a>
                  </div>

                  {images.length > 0 && (
                    <div className="grid grid-cols-3 gap-2">
                      {images.map((img, i) => (
                        <div
                          key={i}
                          className="relative aspect-square rounded-lg overflow-hidden border border-gray-200 group"
                        >
                          <img
                            src={img.preview}
                            alt={`Foto ${i + 1}`}
                            className="w-full h-full object-cover"
                          />
                          {img.uploading && (
                            <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                              <Loader2 className="w-5 h-5 text-white animate-spin" />
                            </div>
                          )}
                          {img.error && (
                            <div className="absolute inset-0 bg-red-500/40 flex items-center justify-center">
                              <span className="text-white text-xs">Error</span>
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => removeImage(i)}
                            disabled={sending === "saving"}
                            aria-label={`Quitar foto ${i + 1}`}
                            className="absolute top-0 right-0 w-11 h-11 flex items-center justify-center text-white disabled:opacity-40"
                          >
                            <span className="p-1 bg-black/70 rounded-full">
                              <X className="w-4 h-4" />
                            </span>
                          </button>
                          {i === 0 && (
                            <span className="absolute bottom-1 left-1 text-[10px] bg-black/60 text-white px-1.5 py-0.5 rounded">
                              Principal
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {canAddMore && (
                    <button
                      type="button"
                      onClick={openFilePicker}
                      disabled={loading}
                      className="w-full flex items-center justify-center gap-2 px-4 py-3 border-2 border-dashed border-gray-300 rounded-lg text-sm text-gray-500 hover:border-emerald-400 hover:text-emerald-600 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Camera className="w-4 h-4" />
                      {images.length === 0 ? "Añadir foto del DEA" : "Añadir otra foto"}
                    </button>
                  )}

                  {rejected > 0 && (
                    <p className="text-sm text-amber-800">
                      {rejected} foto(s) no se ha podido preparar y no se enviará. Prueba con otra
                      en formato JPG.
                    </p>
                  )}

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleFileSelect}
                    className="hidden"
                  />
                </>
              )}
            </div>

            {/* Extra details (collapsible) */}
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowExtraDetails(!showExtraDetails)}
                className="w-full flex items-center justify-between px-4 py-3 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors"
              >
                <span className="flex items-center gap-2">
                  {showExtraDetails ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                  Detalles adicionales (opcional)
                </span>
                <span className="text-xs text-emerald-600 font-normal">
                  Ayuda a la verificación
                </span>
              </button>

              {showExtraDetails && (
                <div className="px-4 pb-4 space-y-3 border-t border-gray-100 pt-3">
                  <div>
                    <label className="block text-xs text-gray-500 mb-1">
                      ¿Cómo se accede al DEA?
                    </label>
                    <textarea
                      name="accessDescription"
                      value={formData.accessDescription}
                      onChange={handleChange}
                      onFocus={() => handleFieldFocus("accessDescription")}
                      rows={2}
                      placeholder="Ej: Entrando por la puerta principal, a la izquierda en recepción"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition-shadow resize-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">Planta / Piso</label>
                      <input
                        type="text"
                        name="floor"
                        value={formData.floor}
                        onChange={handleChange}
                        onFocus={() => handleFieldFocus("floor")}
                        placeholder="Ej: Planta baja"
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition-shadow"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">Ubicación concreta</label>
                      <input
                        type="text"
                        name="specificLocation"
                        value={formData.specificLocation}
                        onChange={handleChange}
                        onFocus={() => handleFieldFocus("specificLocation")}
                        placeholder="Ej: Hall de entrada"
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition-shadow"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-gray-500 mb-1 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      Horario de acceso
                    </label>
                    <input
                      type="text"
                      name="scheduleDescription"
                      value={formData.scheduleDescription}
                      onChange={handleChange}
                      onFocus={() => handleFieldFocus("scheduleDescription")}
                      placeholder="Ej: 24h, Lunes a viernes 9-21h, Solo horario comercial..."
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition-shadow"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Info box */}
            <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-700 flex items-start gap-2">
              <Info className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <span>
                Un administrador revisará y completará los datos. Cuanta más información aportes,
                más rápido se publicará el DEA en el mapa.
              </span>
            </div>

            {(sessionExpired || otherSender) && (
              <div
                ref={sessionExpiredRef}
                role="alert"
                tabIndex={-1}
                className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800 space-y-2"
              >
                {!maybeSent ? (
                  <p>
                    Tu sesión ha caducado y el DEA todavía no se ha enviado. Inicia sesión de nuevo
                    y vuelve a elegir las fotos, o pulsa Enviar DEA para mandarlo sin foto.
                  </p>
                ) : (
                  <>
                    <p>
                      {(sessionExpired || !user) && "Tu sesión ha caducado. "}
                      Puede que el DEA ya haya llegado con el envío anterior.{" "}
                      {images.length > 0 && "Tendrás que elegir las fotos de nuevo. "}
                      {maybeSent.by === null
                        ? "Aquel fue sin sesión: si lo envías con la sesión iniciada, puede quedar repetido."
                        : user && sender !== maybeSent.by
                          ? "Aquel fue con otra cuenta: si lo envías con esta, puede quedar repetido."
                          : "Inicia sesión con la misma cuenta y vuelve a enviarlo. Si lo envías sin iniciar sesión, puede quedar repetido."}
                    </p>
                    {maybeSent.by !== null && (sessionExpired || !user) && (
                      <Link
                        href="/login?volver=/dea/new-simple"
                        onClick={keepDraft}
                        className="inline-block py-2 font-medium underline"
                      >
                        Iniciar sesión y reintentar
                      </Link>
                    )}
                  </>
                )}
              </div>
            )}

            {submitError && (
              <p
                ref={submitErrorRef}
                role="alert"
                tabIndex={-1}
                className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700"
              >
                {submitError}
              </p>
            )}

            {sending === "photos" && images.length > 0 && (
              <button
                type="button"
                onClick={() => cancel.current?.abort()}
                className="w-full py-3 text-sm font-medium text-gray-700 underline"
              >
                Cancelar envío
              </button>
            )}

            {/* Action buttons */}
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setStep(1)}
                disabled={loading}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-3.5 border border-gray-300 text-gray-700 rounded-xl font-medium hover:bg-gray-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <ArrowLeft className="w-4 h-4" />
                Atrás
              </button>

              <button
                type="button"
                onClick={handleSubmit}
                disabled={!canSubmit || loading || preparing}
                className="flex-[2] flex items-center justify-center gap-2 px-4 py-3.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-gray-300 disabled:cursor-not-allowed text-white rounded-xl font-medium transition-colors shadow-sm"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    Guardando...
                  </>
                ) : preparing ? (
                  "Preparando fotos..."
                ) : (
                  "Enviar DEA"
                )}
              </button>
            </div>

            {!canSubmit && (
              <p className="text-center text-xs text-gray-400">
                Escribe al menos el nombre del lugar
              </p>
            )}
          </div>
        )}
      </div>

      {/* ── Success Modal ────────────────────────────────────── */}
      {showSuccess && (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 animate-modal-backdrop p-4"
          onClick={handleSuccessClose}
        >
          <div
            ref={successRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="dea-success-title"
            tabIndex={-1}
            className="bg-white rounded-2xl p-8 max-w-md w-full shadow-2xl text-center animate-modal-content"
            onClick={(e) => e.stopPropagation()}
            // Its only control: the tab key never leaves the dialog
            onKeyDown={(e) => {
              if (e.key !== "Tab") return;
              e.preventDefault();
              e.currentTarget.querySelector("button")?.focus();
            }}
          >
            <div className="w-20 h-20 rounded-full bg-emerald-500 mx-auto mb-6 flex items-center justify-center">
              <svg
                width="48"
                height="48"
                viewBox="0 0 24 24"
                fill="none"
                stroke="white"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </div>

            <h2 id="dea-success-title" className="text-2xl font-bold text-gray-900 mb-3">
              ¡Gracias por tu aporte!
            </h2>

            <p className="text-gray-500 mb-6 leading-relaxed">
              El DEA ha sido registrado y está pendiente de verificación.{" "}
              {photoResult.saved > 0 &&
                "Las fotos que subiste ayudarán mucho a agilizar el proceso. "}
              Un administrador lo revisará pronto.
            </p>

            {photoResult.failed > 0 && (
              <p
                role="status"
                className="mb-6 p-3 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800"
              >
                Atención: {photoResult.failed} de {photoResult.saved + photoResult.failed} foto(s)
                no se han podido subir. El DEA se ha registrado sin ellas.
              </p>
            )}

            {photoResult.unsure > 0 && (
              <p
                role="status"
                className="mb-6 p-3 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800"
              >
                El DEA ya había llegado en un intento anterior y puede que {photoResult.unsure}{" "}
                foto(s) no se hayan incluido.
              </p>
            )}

            {photoResult.unprepared > 0 && (
              <p
                role="status"
                className="mb-6 p-3 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-800"
              >
                El DEA se ha enviado sin {photoResult.unprepared} foto(s) que no se pudo preparar.
              </p>
            )}

            <button
              onClick={handleSuccessClose}
              className="px-8 py-3 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl font-semibold transition-colors"
            >
              Volver al mapa
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

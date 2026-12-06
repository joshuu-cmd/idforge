import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { supabase } from "../../lib/supabase";
import "./IdGenerator.css";

type FieldType = "text" | "date" | "photo";

type TemplateField = {
    id: string;
    label: string;
    type: FieldType;
    required: boolean;
    x: number;
    y: number;
    width: number;
    height: number;
};

type IdGeneratorProps = {
    templateId: string;
    imageUrl: string;
    onClose: () => void;
};

type GeneratorStep = "analyzing" | "review" | "inputs" | "preview";

function clamp(value: number, min: number, max: number) {
    return Math.min(max, Math.max(min, value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTemplateField(value: unknown): value is TemplateField {
    return isRecord(value)
        && typeof value.id === "string"
        && typeof value.label === "string"
        && (value.type === "text" || value.type === "date" || value.type === "photo")
        && typeof value.required === "boolean"
        && [value.x, value.y, value.width, value.height].every(
            (coordinate) => typeof coordinate === "number" && Number.isFinite(coordinate),
        );
}

function loadImage(source: string) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.crossOrigin = "anonymous";
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("Could not load the template image."));
        image.src = source;
    });
}

function loadPhoto(source: string) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("Could not load the selected photo."));
        image.src = source;
    });
}

function IdGenerator({ templateId, imageUrl, onClose }: IdGeneratorProps) {
    const [step, setStep] = useState<GeneratorStep>("analyzing");
    const [fields, setFields] = useState<TemplateField[]>([]);
    const [values, setValues] = useState<Record<string, string>>({});
    const [photos, setPhotos] = useState<Record<string, string>>({});
    const [errorMessage, setErrorMessage] = useState("");
    const [isAnalyzing, setIsAnalyzing] = useState(true);
    const [isDrawing, setIsDrawing] = useState(false);
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        let isActive = true;

        async function analyzeTemplate() {
            try {
                const { data: { session }, error: sessionError } = await supabase.auth.getSession();
                if (!isActive) return;
                if (sessionError || !session) {
                    throw new Error("Please sign in again to analyze this template.");
                }

                const response = await fetch("/api/analyze-id-template", {
                    method: "POST",
                    headers: {
                        Authorization: `Bearer ${session.access_token}`,
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({ templateId }),
                });
                if (!isActive) return;

                let responseBody: unknown;
                try {
                    responseBody = await response.json();
                } catch {
                    responseBody = null;
                }

                if (!response.ok) {
                    const message = isRecord(responseBody) && typeof responseBody.message === "string"
                        ? responseBody.message
                        : "Could not analyze this template. Please try again.";
                    throw new Error(message);
                }

                if (!isRecord(responseBody) || !Array.isArray(responseBody.fields)) {
                    throw new Error("The analysis service returned an invalid field list.");
                }

                const validFields = responseBody.fields
                    .filter(isTemplateField)
                    .map((field) => ({
                        ...field,
                        x: clamp(field.x, 0, 0.95),
                        y: clamp(field.y, 0, 0.95),
                        width: clamp(field.width, 0.05, 1),
                        height: clamp(field.height, 0.02, 1),
                    }));

                if (validFields.length === 0) {
                    setErrorMessage("No fillable fields were detected. You can add fields manually.");
                }
                setFields(validFields);
            } catch (error) {
                if (isActive) {
                    setFields([]);
                    setErrorMessage(
                        error instanceof Error
                            ? error.message
                            : "Could not analyze this template. Please try again.",
                    );
                }
            } finally {
                if (isActive) {
                    setIsAnalyzing(false);
                    setStep("review");
                }
            }
        }

        void analyzeTemplate();
        return () => {
            isActive = false;
        };
    }, [templateId]);

    useEffect(() => {
        if (step !== "preview") return;

        let isActive = true;

        async function drawPreview() {
            const canvas = canvasRef.current;
            const context = canvas?.getContext("2d");
            if (!canvas || !context) {
                setErrorMessage("Your browser could not prepare the generated image.");
                return;
            }

            setIsDrawing(true);
            setErrorMessage("");

            try {
                const templateImage = await loadImage(imageUrl);
                if (!isActive) return;
                canvas.width = templateImage.naturalWidth;
                canvas.height = templateImage.naturalHeight;
                context.drawImage(templateImage, 0, 0);

                for (const field of fields) {
                    const x = Math.round(field.x * canvas.width);
                    const y = Math.round(field.y * canvas.height);
                    const width = Math.round(clamp(field.width, 0.05, 1) * canvas.width);
                    const height = Math.round(clamp(field.height, 0.02, 1) * canvas.height);

                    if (field.type === "photo" && photos[field.id]) {
                        const photo = await loadPhoto(photos[field.id]);
                        if (!isActive) return;
                        context.drawImage(photo, x, y, width, height);
                    } else if (values[field.id]) {
                        context.save();
                        context.beginPath();
                        context.rect(x, y, width, height);
                        context.clip();
                        context.fillStyle = "#111";
                        context.font = `${Math.max(12, Math.floor(height * 0.55))}px Arial, sans-serif`;
                        context.textBaseline = "middle";
                        context.fillText(values[field.id], x + 2, y + height / 2, Math.max(1, width - 4));
                        context.restore();
                    }
                }
            } catch {
                if (isActive) {
                    setErrorMessage("Could not create the preview. Check that the template image is available and try again.");
                }
            } finally {
                if (isActive) setIsDrawing(false);
            }
        }

        void drawPreview();
        return () => {
            isActive = false;
        };
    }, [fields, imageUrl, photos, step, values]);

    function updateField(fieldId: string, patch: Partial<TemplateField>) {
        setFields((current) => current.map((field) =>
            field.id === fieldId ? { ...field, ...patch } : field,
        ));
    }

    function handlePhotoChange(fieldId: string, event: ChangeEvent<HTMLInputElement>) {
        const file = event.currentTarget.files?.[0];
        if (!file) return;

        if (!file.type.startsWith("image/")) {
            setErrorMessage("Choose an image file for the photo field.");
            return;
        }

        const reader = new FileReader();
        reader.onload = () => {
            const result = reader.result;
            if (typeof result === "string") {
                setPhotos((current) => ({ ...current, [fieldId]: result }));
                setErrorMessage("");
            }
        };
        reader.onerror = () => setErrorMessage("Could not read the selected photo.");
        reader.readAsDataURL(file);
    }

    function continueToInputs() {
        if (fields.length === 0) {
            setErrorMessage("Add at least one field before continuing.");
            return;
        }

        if (fields.some((field) => !field.label.trim())) {
            setErrorMessage("Every field needs a label.");
            return;
        }

        setErrorMessage("");
        setStep("inputs");
    }

    function generatePreview(event: ChangeEvent<HTMLFormElement>) {
        event.preventDefault();
        const missingField = fields.find((field) =>
            field.required && (field.type === "photo" ? !photos[field.id] : !values[field.id]?.trim()),
        );

        if (missingField) {
            setErrorMessage(`${missingField.label} is required.`);
            return;
        }

        setErrorMessage("");
        setStep("preview");
    }

    function downloadImage() {
        const canvas = canvasRef.current;
        if (!canvas) return;

        canvas.toBlob((blob) => {
            if (!blob) {
                setErrorMessage("Could not export the image. Please try again.");
                return;
            }

            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = "generated-id.png";
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        }, "image/png");
    }

    return (
        <main className="id-generator">
            <button type="button" onClick={onClose}>← Back to saved templates</button>
            <h1>Generate ID</h1>
            {isAnalyzing && (
                <p role="status">
                    AI is reading the template. The template image is sent to Google Gemini for field detection.
                </p>
            )}
            {errorMessage && <p className="template-upload-message" role="alert">{errorMessage}</p>}

            {step === "review" && !isAnalyzing && (
                <section>
                    <h2>Review detected fields</h2>
                    <p>Check the fields before entering information. You can rename, remove, or add fields.</p>
                    {fields.map((field) => (
                        <fieldset className="id-generator-field-review" key={field.id}>
                            <label>
                                Field name
                                <input
                                    value={field.label}
                                    onChange={(event) => updateField(field.id, { label: event.currentTarget.value })}
                                />
                            </label>
                            <label>
                                Type
                                <select
                                    value={field.type}
                                    onChange={(event) => {
                                        const type = event.currentTarget.value;
                                        if (type === "text" || type === "date" || type === "photo") {
                                            updateField(field.id, { type });
                                        }
                                    }}
                                >
                                    <option value="text">Text</option>
                                    <option value="date">Date</option>
                                    <option value="photo">Photo</option>
                                </select>
                            </label>
                            <label>
                                Required
                                <input
                                    type="checkbox"
                                    checked={field.required}
                                    onChange={(event) => updateField(field.id, { required: event.currentTarget.checked })}
                                />
                            </label>
                            <label>
                                X position (%)
                                <input
                                    type="number"
                                    min="0"
                                    max="95"
                                    value={Math.round(field.x * 100)}
                                    onChange={(event) => updateField(field.id, { x: clamp(Number(event.currentTarget.value) / 100, 0, 0.95) })}
                                />
                            </label>
                            <label>
                                Y position (%)
                                <input
                                    type="number"
                                    min="0"
                                    max="95"
                                    value={Math.round(field.y * 100)}
                                    onChange={(event) => updateField(field.id, { y: clamp(Number(event.currentTarget.value) / 100, 0, 0.95) })}
                                />
                            </label>
                            <button
                                type="button"
                                onClick={() => setFields((current) => current.filter((item) => item.id !== field.id))}
                            >
                                Remove field
                            </button>
                        </fieldset>
                    ))}
                    <button
                        type="button"
                        onClick={() => setFields((current) => [...current, {
                            id: crypto.randomUUID(),
                            label: `Field ${current.length + 1}`,
                            type: "text",
                            required: false,
                            x: 0.1,
                            y: 0.8,
                            width: 0.8,
                            height: 0.08,
                        }])}
                    >
                        Add field
                    </button>
                    <button type="button" onClick={continueToInputs}>Approve fields</button>
                </section>
            )}

            {step === "inputs" && (
                <form onSubmit={generatePreview}>
                    <h2>Enter ID details</h2>
                    {fields.map((field) => (
                        <label className="id-generator-input" key={field.id}>
                            {field.label}{field.required ? " *" : ""}
                            {field.type === "photo" ? (
                                <input
                                    type="file"
                                    accept="image/*"
                                    required={field.required && !photos[field.id]}
                                    onChange={(event) => handlePhotoChange(field.id, event)}
                                />
                            ) : (
                                <input
                                    type={field.type}
                                    required={field.required}
                                    value={values[field.id] ?? ""}
                                    onChange={(event) => setValues((current) => ({
                                        ...current,
                                        [field.id]: event.currentTarget.value,
                                    }))}
                                />
                            )}
                        </label>
                    ))}
                    <button type="submit">Create preview</button>
                </form>
            )}

            {step === "preview" && (
                <section className="id-generator-print">
                    <h2>Generated ID preview</h2>
                    {isDrawing && <p role="status">Preparing preview...</p>}
                    <canvas ref={canvasRef} aria-label="Generated ID preview" />
                    <div className="id-generator-actions">
                        <button type="button" onClick={() => setStep("inputs")}>Edit details</button>
                        <button type="button" onClick={downloadImage} disabled={isDrawing}>Save as image</button>
                        <button type="button" onClick={() => window.print()} disabled={isDrawing}>
                            Print / Save as PDF
                        </button>
                    </div>
                </section>
            )}
        </main>
    );
}

export default IdGenerator;

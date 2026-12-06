import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { getEdgeFunctionErrorMessage } from "../../lib/edgeFunctionError";
import IdGenerator from "./IdGenerator";

type TemplateGalleryProps = {
    onClose: () => void;
    mode?: "manage" | "generate";
};

type SavedTemplate = {
    id: string;
    imageUrl: string;
};

function TemplateGallery({ onClose, mode = "manage" }: TemplateGalleryProps) {
    const [templates, setTemplates] = useState<SavedTemplate[]>([]);
    const [activeTemplate, setActiveTemplate] = useState<SavedTemplate | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [errorMessage, setErrorMessage] = useState("");
    const [deletingTemplateId, setDeletingTemplateId] = useState("");

    useEffect(() => {
        let isActive = true;

        async function loadTemplates() {
            const { data: { user }, error: userError } = await supabase.auth.getUser();
            if (!isActive) return;

            if (userError || !user) {
                setErrorMessage("Please sign in again to view your saved templates.");
                setIsLoading(false);
                return;
            }

            const { data: savedTemplates, error: templatesError } = await supabase
                .from("templates")
                .select("id, image_path")
                .eq("user_id", user.id);

            if (!isActive) return;

            if (templatesError) {
                setErrorMessage(`Could not load your templates: ${templatesError.message}`);
                setIsLoading(false);
                return;
            }

            const results = await Promise.all(savedTemplates.map(async (template) => {
                const { data, error } = await supabase.storage
                    .from("template-images")
                    .createSignedUrl(template.image_path, 60 * 60);
                return { id: template.id, imageUrl: data?.signedUrl, error };
            }));

            if (!isActive) return;

            const availableTemplates = results
                .filter((template): template is typeof template & { imageUrl: string } => Boolean(template.imageUrl))
                .map(({ id, imageUrl }) => ({ id, imageUrl }));
            setTemplates(availableTemplates);

            const failedImages = results.filter((template) => template.error);
            if (failedImages.length > 0) {
                setErrorMessage(`Could not load ${failedImages.length} saved template image${failedImages.length === 1 ? "" : "s"}.`);
            }
            setIsLoading(false);
        }

        void loadTemplates();
        return () => {
            isActive = false;
        };
    }, []);

    async function handleDownload(template: SavedTemplate) {
        setErrorMessage("");

        try {
            const response = await fetch(template.imageUrl);
            if (!response.ok) {
                throw new Error(`Download failed with status ${response.status}.`);
            }

            const image = await response.blob();
            const downloadUrl = URL.createObjectURL(image);
            const link = document.createElement("a");
            const extension = image.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
            link.href = downloadUrl;
            link.download = `template-${template.id}.${extension}`;
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
        } catch {
            setErrorMessage("Could not save this template to your device. Please try again.");
        }
    }

    async function handleDelete(template: SavedTemplate) {
        if (!window.confirm("Delete this saved template? This cannot be undone.")) {
            return;
        }

        setDeletingTemplateId(template.id);
        setErrorMessage("");

        const { data, error } = await supabase.functions.invoke<{ warning?: string }>(
            "delete-id-template",
            { body: { templateId: template.id } },
        );

        if (error) {
            setErrorMessage(await getEdgeFunctionErrorMessage(
                error,
                "template deletion service",
                "Could not delete this template. Please try again.",
            ));
            setDeletingTemplateId("");
            return;
        }

        setTemplates((current) => current.filter((savedTemplate) => savedTemplate.id !== template.id));
        if (data?.warning) setErrorMessage(data.warning);
        setDeletingTemplateId("");
    }

    if (activeTemplate) {
        return (
            <IdGenerator
                templateId={activeTemplate.id}
                imageUrl={activeTemplate.imageUrl}
                onClose={() => setActiveTemplate(null)}
            />
        );
    }

    return (
        <main id="template-gallery">
            <button id="designer" onClick={onClose}>
                ⬅ &nbsp; Back to {mode === "generate" ? "Dashboard" : "Designer"}
            </button>
            <h1>{mode === "generate" ? "Choose a template" : "Saved Templates"}</h1>
            {isLoading && <p>Loading saved templates...</p>}
            {errorMessage && <p className="template-upload-message" role="alert">{errorMessage}</p>}
            {!isLoading && templates.length === 0 && !errorMessage && <p>You have no saved templates yet.</p>}
            <div className="template-gallery-grid">
                {templates.map((template) => (
                    <article className="saved-template-card" key={template.id}>
                        <img src={template.imageUrl} alt="Saved template" />
                        <div className="saved-template-actions">
                            {mode === "generate" && (
                                <button type="button" onClick={() => setActiveTemplate(template)}>
                                    Generate ID
                                </button>
                            )}
                            <button type="button" onClick={() => void handleDownload(template)}>
                                Save to device
                            </button>
                            <button
                                type="button"
                                onClick={() => void handleDelete(template)}
                                disabled={deletingTemplateId === template.id}
                            >
                                {deletingTemplateId === template.id ? "Deleting..." : "Delete"}
                            </button>
                        </div>
                    </article>
                ))}
            </div>
        </main>
    );
}

export default TemplateGallery;
import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";

type TemplateGalleryProps = {
    onClose: () => void;
};

type SavedTemplate = {
    id: string;
    imageUrl: string;
};

function TemplateGallery({ onClose }: TemplateGalleryProps) {
    const [templates, setTemplates] = useState<SavedTemplate[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [errorMessage, setErrorMessage] = useState("");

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

    return (
        <main id="template-gallery">
            <button id="designer" onClick={onClose}>⬅ &nbsp; Back to Designer</button>
            <h1>Saved Templates</h1>
            {isLoading && <p>Loading saved templates...</p>}
            {errorMessage && <p className="template-upload-message" role="alert">{errorMessage}</p>}
            {!isLoading && templates.length === 0 && !errorMessage && <p>You have no saved templates yet.</p>}
            <div className="template-gallery-grid">
                {templates.map((template) => (
                    <img key={template.id} src={template.imageUrl} alt="Saved template" />
                ))}
            </div>
        </main>
    );
}

export default TemplateGallery;
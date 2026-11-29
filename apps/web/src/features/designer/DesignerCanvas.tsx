
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { supabase } from "../../lib/supabase";

type TemplateProps = {
    onClose: () => void;
    onViewTemplates: () => void;
};

function Template({ onClose, onViewTemplates }: TemplateProps) {
    const [selectedFile, setSelectedFile] = useState<File | null>(null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [isUploading, setIsUploading] = useState(false);
    const [isUploaded, setIsUploaded] = useState(false);
    const [errorMessage, setErrorMessage] = useState("");
    const [successMessage, setSuccessMessage] = useState("");
    const fileInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (previewUrl) return () => URL.revokeObjectURL(previewUrl);
    }, [previewUrl]);

    function handleImageChange(event: ChangeEvent<HTMLInputElement>) {
        const file = event.currentTarget.files?.[0];
        if (!file) return;

        if (!file.type.startsWith("image/")) {
            setSelectedFile(null);
            setPreviewUrl(null);
            setErrorMessage("Please choose an image file.");
            return;
        }

        setSelectedFile(file);
        setPreviewUrl(URL.createObjectURL(file));
        setIsUploaded(false);
        setErrorMessage("");
        setSuccessMessage("");
    }

    function handleCancel() {
        setSelectedFile(null);
        setPreviewUrl(null);
        setErrorMessage("");
        setSuccessMessage("");
        setIsUploaded(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
    }

    async function handleUpload() {
        if (!selectedFile || isUploading || isUploaded) return;

        setIsUploading(true);
        setErrorMessage("");
        setSuccessMessage("");

        const { data: { user }, error: userError } = await supabase.auth.getUser();
        if (userError || !user) {
            setErrorMessage("Please sign in again before uploading an image.");
            setIsUploading(false);
            return;
        }

        const imagePath = `${user.id}/${crypto.randomUUID()}`;
        const { data: template, error: templateError } = await supabase
            .from("templates")
            .insert({ user_id: user.id, image_path: imagePath })
            .select("id")
            .single();

        if (templateError) {
            setErrorMessage(`Could not save this template: ${templateError.message}`);
            setIsUploading(false);
            return;
        }

        const { error: uploadError } = await supabase.storage
            .from("template-images")
            .upload(imagePath, selectedFile, {
                contentType: selectedFile.type,
                upsert: false,
            });

        if (uploadError) {
            const { error: cleanupError } = await supabase
                .from("templates")
                .delete()
                .eq("id", template.id);

            setErrorMessage(cleanupError
                ? `Image upload failed: ${uploadError.message}. Could not remove its template record: ${cleanupError.message}`
                : `Image upload failed: ${uploadError.message}`);
            setIsUploading(false);
            return;
        }

        setIsUploaded(true);
        setSuccessMessage("Image uploaded and saved to your templates.");
        setIsUploading(false);
    }

    return (
        <div id="template">
            <button id="designer" onClick={onClose}>⬅ &nbsp; Back to Dashboard</button>
            <h2>Design Your Template</h2>
            <div>
                <div id="front">
                    {previewUrl ? (
                        <img className="template-image-preview" src={previewUrl} alt="Template preview" />
                    ) : (
                        <>
                            <p>Drag And Drop Here</p>
                            <p>OR</p>
                        </>
                    )}

                    <label htmlFor="template-image">Upload Image</label>
                    <input
                        ref={fileInputRef}
                        id="template-image"
                        type="file"
                        accept="image/*"
                        onChange={handleImageChange}
                        disabled={isUploading}
                    />
                    {selectedFile && (
                        <div className="template-upload-actions">
                            {!isUploaded && (
                                <button type="button" onClick={handleUpload} disabled={isUploading}>
                                    {isUploading ? "Uploading..." : "Upload"}
                                </button>
                            )}
                            <button type="button" onClick={handleCancel} disabled={isUploading}>
                                {isUploaded ? "Choose another image" : "Cancel"}
                            </button>
                        </div>
                    )}
                    {errorMessage && <p className="template-upload-message" role="alert">{errorMessage}</p>}
                    {successMessage && <p className="template-upload-message" role="status">{successMessage}</p>}
                </div>
            </div>
            <button id="saved-templates" onClick={onViewTemplates}>View saved Templates</button>
        </div>
    );
}

export default Template;
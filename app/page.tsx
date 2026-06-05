"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

const categories = ["Top", "Bottom", "Shoes", "Outerwear", "Accessory"];

type ClothingItem = {
  id: string;
  name: string;
  category: string;
  imageUrl: string;
  storagePath: string;
};

type DatabaseClothingItem = {
  id: string;
  name: string;
  category: string;
  image_url: string;
  storage_path: string;
};

export default function Home() {
  const [gender, setGender] = useState("Girl");
  const [height, setHeight] = useState("66");
  const [weight, setWeight] = useState("140");

  const [selectedCategory, setSelectedCategory] = useState("Top");
  const [wardrobe, setWardrobe] = useState<ClothingItem[]>([]);
  const [outfit, setOutfit] = useState<Record<string, ClothingItem>>({});

  const [isUploading, setIsUploading] = useState(false);
  const [isLoadingWardrobe, setIsLoadingWardrobe] = useState(true);

  const [modelImageUrl, setModelImageUrl] = useState("");
  const [isUploadingModel, setIsUploadingModel] = useState(false);

  const [generatedImageUrl, setGeneratedImageUrl] = useState("");
  const [tryOnMessage, setTryOnMessage] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);

  const loadWardrobe = useCallback(async () => {
    setIsLoadingWardrobe(true);

    const { data, error } = await supabase
      .from("clothing_items")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      alert("Failed to load wardrobe: " + error.message);
      setIsLoadingWardrobe(false);
      return;
    }

    const formattedItems: ClothingItem[] = (data || []).map(
      (item: DatabaseClothingItem) => ({
        id: item.id,
        name: item.name,
        category: item.category,
        imageUrl: item.image_url,
        storagePath: item.storage_path,
      })
    );

    setWardrobe(formattedItems);
    setIsLoadingWardrobe(false);
  }, []);

  const loadProfile = useCallback(async () => {
    const { data, error } = await supabase
      .from("profile")
      .select("*")
      .eq("id", 1)
      .single();

    if (error) {
      console.log("No saved profile yet:", error.message);
      return;
    }

    setGender(data.gender);
    setHeight(data.height);
    setWeight(data.weight);
  }, []);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      loadWardrobe();
      loadProfile();
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [loadWardrobe, loadProfile]);

  async function saveProfile() {
    const { error } = await supabase.from("profile").upsert({
      id: 1,
      gender,
      height,
      weight,
      updated_at: new Date().toISOString(),
    });

    if (error) {
      alert("Failed to save profile: " + error.message);
      return;
    }

    alert("Profile saved!");
  }

  async function handleUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []);

    if (files.length === 0) {
      return;
    }

    setIsUploading(true);

    for (const file of files) {
      const fileExt = file.name.split(".").pop();
      const fileName = `${crypto.randomUUID()}.${fileExt}`;
      const filePath = `demo-user/${fileName}`;

      const { error: uploadError } = await supabase.storage
        .from("clothing")
        .upload(filePath, file);

      if (uploadError) {
        alert("Upload failed: " + uploadError.message);
        continue;
      }

      const { data: publicUrlData } = supabase.storage
        .from("clothing")
        .getPublicUrl(filePath);

      const { data: insertedItem, error: insertError } = await supabase
        .from("clothing_items")
        .insert({
          name: file.name.replace(/\.[^/.]+$/, ""),
          category: selectedCategory,
          image_url: publicUrlData.publicUrl,
          storage_path: filePath,
        })
        .select()
        .single();

      if (insertError) {
        alert("Image uploaded, but database save failed: " + insertError.message);
        continue;
      }

      const newItem: ClothingItem = {
        id: insertedItem.id,
        name: insertedItem.name,
        category: insertedItem.category,
        imageUrl: insertedItem.image_url,
        storagePath: insertedItem.storage_path,
      };

      setWardrobe((currentItems) => [newItem, ...currentItems]);
    }

    setIsUploading(false);
    event.target.value = "";
  }

  async function handleModelUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    setIsUploadingModel(true);

    const fileExt = file.name.split(".").pop();
    const fileName = `${crypto.randomUUID()}.${fileExt}`;
    const filePath = `demo-user/models/${fileName}`;

    const { error } = await supabase.storage
      .from("clothing")
      .upload(filePath, file);

    if (error) {
      alert("Model upload failed: " + error.message);
      setIsUploadingModel(false);
      return;
    }

    const { data } = supabase.storage.from("clothing").getPublicUrl(filePath);

    setModelImageUrl(data.publicUrl);
    setIsUploadingModel(false);
    event.target.value = "";
  }

  function selectClothing(item: ClothingItem) {
    setOutfit((currentOutfit) => {
      return {
        ...currentOutfit,
        [item.category]: item,
      };
    });

    setTryOnMessage("");
    setGeneratedImageUrl("");
  }

  async function removeClothing(item: ClothingItem) {
    const { error: databaseError } = await supabase
      .from("clothing_items")
      .delete()
      .eq("id", item.id);

    if (databaseError) {
      alert("Failed to delete clothing item: " + databaseError.message);
      return;
    }

    const { error: storageError } = await supabase.storage
      .from("clothing")
      .remove([item.storagePath]);

    if (storageError) {
      alert("Database item deleted, but image delete failed: " + storageError.message);
    }

    setWardrobe((currentItems) =>
      currentItems.filter((currentItem) => currentItem.id !== item.id)
    );

    setOutfit((currentOutfit) => {
      const updatedOutfit = { ...currentOutfit };

      Object.keys(updatedOutfit).forEach((category) => {
        if (updatedOutfit[category].id === item.id) {
          delete updatedOutfit[category];
        }
      });

      return updatedOutfit;
    });

    setTryOnMessage("");
    setGeneratedImageUrl("");
  }

  async function generateTryOn() {
    if (!modelImageUrl) {
      alert("Upload a model/person image first.");
      return;
    }

    if (Object.keys(outfit).length === 0) {
      alert("Pick at least one clothing item first.");
      return;
    }

    setIsGenerating(true);
    setTryOnMessage("");
    setGeneratedImageUrl("");

    try {
      const response = await fetch("/api/try-on", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          modelImageUrl,
          outfit,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        alert(data.message || "Try-on failed.");
        setIsGenerating(false);
        return;
      }

      setTryOnMessage(data.message);
      setGeneratedImageUrl(data.generatedImageUrl);
    } catch (error) {
      console.error(error);
      alert("Try-on failed. Check your terminal for more details.");
    }

    setIsGenerating(false);
  }

  return (
    <main className="min-h-screen bg-stone-100 p-6 text-slate-900">
      <div className="mx-auto max-w-7xl">
        <header className="mb-8">
          <p className="mb-3 inline-block rounded-full bg-white px-4 py-2 text-sm font-bold shadow-sm">
            Virtual Wardrobe MVP
          </p>

          <h1 className="text-5xl font-black tracking-tight">
            Bring your wardrobe back to life.
          </h1>

          <p className="mt-4 max-w-2xl text-lg text-slate-600">
            Upload clothing you already own, pick an outfit, and preview it on a
            simple virtual model. Then test the free AI try-on prototype.
          </p>
        </header>

        <div className="grid gap-6 lg:grid-cols-[320px_1fr_340px]">
          <section className="rounded-3xl bg-white p-6 shadow-sm">
            <h2 className="text-2xl font-black">Create your model</h2>

            <label className="mt-5 block">
              <span className="font-bold">Gender</span>
              <select
                value={gender}
                onChange={(event) => setGender(event.target.value)}
                className="mt-2 w-full rounded-xl border border-slate-300 p-3"
              >
                <option>Girl</option>
                <option>Boy</option>
              </select>
            </label>

            <label className="mt-4 block">
              <span className="font-bold">Height, inches</span>
              <input
                value={height}
                onChange={(event) => setHeight(event.target.value)}
                className="mt-2 w-full rounded-xl border border-slate-300 p-3"
                placeholder="66"
              />
            </label>

            <label className="mt-4 block">
              <span className="font-bold">Weight, pounds</span>
              <input
                value={weight}
                onChange={(event) => setWeight(event.target.value)}
                className="mt-2 w-full rounded-xl border border-slate-300 p-3"
                placeholder="140"
              />
            </label>

            <button
              onClick={saveProfile}
              className="mt-5 w-full rounded-2xl bg-slate-900 px-4 py-3 font-black text-white hover:bg-slate-800"
            >
              Save model info
            </button>

            <div className="mt-8 border-t pt-6">
              <h2 className="text-2xl font-black">Upload model photo</h2>

              <p className="mt-2 text-sm text-slate-500">
                The free AI model needs a real person photo to dress.
              </p>

              <label className="mt-5 flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center hover:bg-slate-100">
                <span className="font-black">
                  {isUploadingModel ? "Uploading model..." : "Upload model image"}
                </span>
                <span className="mt-2 text-sm text-slate-500">
                  Use a clear full-body or upper-body photo.
                </span>

                <input
                  type="file"
                  accept="image/*"
                  onChange={handleModelUpload}
                  className="hidden"
                />
              </label>

              {modelImageUrl && (
                <div className="mt-4 rounded-2xl bg-slate-50 p-3">
                  <img
                    src={modelImageUrl}
                    alt="Uploaded model"
                    className="max-h-64 w-full rounded-xl object-contain"
                  />
                </div>
              )}
            </div>

            <div className="mt-8 border-t pt-6">
              <h2 className="text-2xl font-black">Upload clothing</h2>

              <label className="mt-5 block">
                <span className="font-bold">Clothing category</span>
                <select
                  value={selectedCategory}
                  onChange={(event) => setSelectedCategory(event.target.value)}
                  className="mt-2 w-full rounded-xl border border-slate-300 p-3"
                >
                  {categories.map((category) => (
                    <option key={category}>{category}</option>
                  ))}
                </select>
              </label>

              <label className="mt-5 flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center hover:bg-slate-100">
                <span className="font-black">
                  {isUploading ? "Uploading..." : "Upload clothing image"}
                </span>
                <span className="mt-2 text-sm text-slate-500">
                  Choose a photo from your computer.
                </span>

                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleUpload}
                  className="hidden"
                />
              </label>
            </div>
          </section>

          <section className="rounded-3xl bg-white p-6 shadow-sm">
            <h2 className="mb-4 text-2xl font-black">Virtual model</h2>

            <div className="flex min-h-[520px] items-center justify-center rounded-3xl bg-slate-50 p-6">
              <div className="relative flex flex-col items-center">
                <div className="mb-3 h-20 w-20 rounded-full bg-orange-200" />

                <div className="relative h-52 w-32 rounded-t-full bg-slate-300">
                  {outfit.Top && (
                    <img
                      src={outfit.Top.imageUrl}
                      alt={outfit.Top.name}
                      className="absolute left-1/2 top-6 z-20 max-h-40 max-w-[180px] -translate-x-1/2 object-contain drop-shadow-xl"
                    />
                  )}

                  {outfit.Outerwear && (
                    <img
                      src={outfit.Outerwear.imageUrl}
                      alt={outfit.Outerwear.name}
                      className="absolute left-1/2 top-3 z-30 max-h-44 max-w-[200px] -translate-x-1/2 object-contain drop-shadow-xl"
                    />
                  )}

                  {outfit.Accessory && (
                    <img
                      src={outfit.Accessory.imageUrl}
                      alt={outfit.Accessory.name}
                      className="absolute left-1/2 -top-20 z-40 max-h-24 max-w-[150px] -translate-x-1/2 object-contain drop-shadow-xl"
                    />
                  )}
                </div>

                <div className="relative mt-2 flex gap-5">
                  <div className="h-44 w-10 rounded-b-full bg-slate-300" />
                  <div className="h-44 w-10 rounded-b-full bg-slate-300" />

                  {outfit.Bottom && (
                    <img
                      src={outfit.Bottom.imageUrl}
                      alt={outfit.Bottom.name}
                      className="absolute left-1/2 top-0 z-20 max-h-52 max-w-[180px] -translate-x-1/2 object-contain drop-shadow-xl"
                    />
                  )}
                </div>

                {outfit.Shoes && (
                  <img
                    src={outfit.Shoes.imageUrl}
                    alt={outfit.Shoes.name}
                    className="mt-2 max-h-20 max-w-[180px] object-contain drop-shadow-xl"
                  />
                )}

                <div className="mt-6 rounded-full bg-white px-4 py-2 text-sm font-bold shadow-sm">
                  {gender} model · {height} in · {weight} lbs
                </div>
              </div>
            </div>

            {generatedImageUrl && (
              <div className="mt-6 rounded-3xl bg-slate-50 p-4">
                <h3 className="mb-3 text-xl font-black">AI try-on result</h3>
                <img
                  src={generatedImageUrl}
                  alt="Generated AI try-on result"
                  className="w-full rounded-2xl object-contain"
                />
              </div>
            )}
          </section>

          <section className="rounded-3xl bg-white p-6 shadow-sm">
            <h2 className="text-2xl font-black">Current outfit</h2>

            <div className="mt-5 space-y-3">
              {categories.map((category) => (
                <div key={category} className="rounded-2xl bg-slate-50 p-4">
                  <p className="font-black">{category}</p>
                  <p className="text-sm text-slate-500">
                    {outfit[category]?.name || "Nothing selected"}
                  </p>
                </div>
              ))}
            </div>

            <button
              onClick={() => {
                setOutfit({});
                setTryOnMessage("");
                setGeneratedImageUrl("");
              }}
              className="mt-5 w-full rounded-2xl bg-slate-900 px-4 py-4 font-black text-white"
            >
              Clear outfit
            </button>

            <button
              onClick={generateTryOn}
              disabled={isGenerating}
              className="mt-3 w-full rounded-2xl bg-purple-700 px-4 py-4 font-black text-white hover:bg-purple-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isGenerating ? "Generating..." : "Generate free AI try-on"}
            </button>

            {tryOnMessage && (
              <div className="mt-4 rounded-2xl bg-purple-50 p-4 text-sm font-semibold text-purple-800">
                {tryOnMessage}
              </div>
            )}
          </section>
        </div>

        <section className="mt-6 rounded-3xl bg-white p-6 shadow-sm">
          <h2 className="text-2xl font-black">Your wardrobe</h2>

          {isLoadingWardrobe ? (
            <div className="mt-5 rounded-3xl bg-slate-50 p-10 text-center">
              <p className="font-bold text-slate-600">Loading wardrobe...</p>
            </div>
          ) : wardrobe.length === 0 ? (
            <div className="mt-5 rounded-3xl bg-slate-50 p-10 text-center">
              <p className="font-bold text-slate-600">
                No clothing uploaded yet.
              </p>
              <p className="mt-2 text-sm text-slate-500">
                Upload a clothing image to start building outfits.
              </p>
            </div>
          ) : (
            <div className="mt-5 grid gap-4 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-5">
              {wardrobe.map((item) => (
                <div
                  key={item.id}
                  className="rounded-3xl border border-slate-200 bg-white p-3 shadow-sm"
                >
                  <button
                    onClick={() => selectClothing(item)}
                    className="w-full text-left"
                  >
                    <div className="flex h-32 items-center justify-center rounded-2xl bg-slate-50">
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        className="max-h-28 max-w-full object-contain"
                      />
                    </div>

                    <p className="mt-3 truncate font-black">{item.name}</p>
                    <p className="text-sm text-slate-500">{item.category}</p>
                  </button>

                  <button
                    onClick={() => removeClothing(item)}
                    className="mt-3 w-full rounded-xl bg-red-50 px-3 py-2 text-sm font-bold text-red-600 hover:bg-red-100"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

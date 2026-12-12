# Datasets for ISIBUKO clothes and wig try-on

Checked on 2026-12-12 against each dataset's own page. Licences change, so
check again before any large download or before launch.

ISIBUKO is a commercial product, so only the first group can be used to
train models that ship. "Research only" sets may not be used to train or tune
ISIBUKO's models at all, not even as a starting point.

## 1. Commercial use allowed (with attribution)

| Source | What it gives | Licence | How to get it |
| --- | --- | --- | --- |
| [Open Images V7](https://github.com/openimages/dataset/blob/main/READMEV2.md) | People with masks for Person, Man, Woman, Clothing, Shirt, Dress, Jeans, Trousers, Suit, Shorts, Skirt, Hat. **No hair masks** (hair has boxes only). | Annotations CC BY 4.0. Images "listed as" CC BY 2.0, and Google gives no warranty, so each image's licence is kept and checked per image. | Direct download, no sign-up. `isibuko_ml/data/openimages.py` does it and keeps only images whose own licence is CC BY 2.0. |
| [Fashionpedia](https://fashionpedia.github.io/home/data_license.html) | Fashion photos with garment parts and attributes (sleeves, necklines, lengths). Good next source for upper and lower clothing labels. | Annotations CC BY 4.0. Images belong to their owners and follow Flickr, Unsplash, Burst, Freestocks, Kaboompics and Pexels terms. | Direct download links in the [Fashionpedia repo](https://github.com/cvdfoundation/fashionpedia), no sign-up. Not downloaded yet. |
| [MediaPipe Selfie Multiclass segmenter](https://huggingface.co/litert-community/MediaPipe-ImageSegmenter-Selfie-Multiclass) (a model, not data) | Labels hair, face skin, body skin, clothes and accessories. Used as the teacher that fills Open Images' missing hair masks. | Apache-2.0 per its model card. | Direct download from Google's model bucket. |

Images of real people are personal information under POPIA even when the
copyright licence allows reuse. See "POPIA" in `README.md`.

## 2. Unclear: check before training on it

| Source | Why it is unclear |
| --- | --- |
| [FairFace](https://github.com/joojs/fairface) | The repo says CC BY 4.0, but it does not list a licence for each photo. It is useful for checking that results hold across skin tones and ages. Use it only for internal testing until each photo's rights are clear. |

## 3. Needs permission (sign-up, a signed form, or a paid licence)

Nothing here was downloaded or requested. Each one needs you to sign or ask in your own name.

| Source | What it would add | What it takes |
| --- | --- | --- |
| [BEDLAM](https://bedlam.is.tue.mpg.de/license.html) | Synthetic videos of bodies in clothes and hair, with exact 3D ground truth. Strong for motion. | The free licence is non-commercial and bans training commercial systems. A commercial licence is by email to Max Planck Innovation. |
| [CAPE](https://cape.is.tue.mpg.de/dataset.html) | 3D scans of clothed people moving. | Sign-up and licence acceptance first. The licence text is behind the account. |
| [DeepFashion2](https://github.com/switchablenorms/DeepFashion2) | Clothing images with landmarks. | A form to get the unzip password. The repo shows no licence; treat it as research only unless the authors say otherwise. |

## 4. Research only: do not use for ISIBUKO models

| Source | Terms on its own page |
| --- | --- |
| [VITON-HD](https://github.com/shadow2496/VITON-HD) | CC BY-NC 4.0, "for research purposes only". |
| [Dress Code](https://github.com/aimagelab/dress-code) | "Will not be released to private companies." Institutional email and a hand-signed form. |
| [SHHQ](https://stylegan-human.github.io/data.html) | "Non-commercial research purposes only", hand-signed agreement. |
| [MV-Fashion](https://huggingface.co/MV-Fashion) | Hugging Face page: non-commercial academic research only, with an agreement. |
| [CelebAMask-HQ](https://mmlab.ie.cuhk.edu.hk/projects/CelebA/CelebAMask_HQ.html) | "Non-commercial research purposes only". |

Most public paired try-on sets (a person photo plus the flat garment photo)
are in this group. That is why ISIBUKO trains its fitting modules
self-supervised on single photos (see `README.md`) instead.

## 5. Data ISIBUKO can own outright

These cost effort rather than licence fees, and ISIBUKO would own them:

1. **Its own consented capture.** Short phone clips of people turning, walking
   and raising their arms, in different hair types and skin tones, with a
   signed POPIA consent form per person. This is the best source for smooth
   motion and for hair the open sets miss (coils, braids, locs, bald and
   short cuts).
2. **Its own product photos.** Flat and on-model photos of the wigs and
   clothes sold through ISIBUKO, with written permission from the seller.
3. **Synthetic renders.** 3D wigs and garments rendered on 3D people under
   many lights and poses. Every pixel and label is exact, and the 3D scan
   work at Fumoca could produce these.

export type CreativePreviewKind = "image" | "edit" | "video" | "photo" | "illustration" | "vector" | "wordmark" | "lettermark" | "symbol";
export type WorkTask = {
  id: string;
  label: string;
  purpose: string;
  prompts: string[];
  models?: string[];
  rules?: string[];
  creative?: { steps: string[]; samples: { id: CreativePreviewKind; label: string }[] };
  inactive?: boolean;
  /** Renders a dedicated editor in place of the prompt and model editor. */
  view?: "chapters";
};
export type Workflow = { id: string; label: string; tasks: WorkTask[] };

export const adminWorkflows: Workflow[] = [
  { id: "assistant", label: "Assistant", tasks: [
    { id: "reply", label: "Chat reply", purpose: "Shapes how the project assistant answers questions and responds to feedback.", models: ["assistant.reply"], prompts: ["assistant.replySystem", "assistant.reply", "shared.operator", "shared.context", "shared.approvedBrand"] },
    { id: "edits", label: "Edit the workspace", purpose: "Turns a request into a saved edit. Simple metadata changes use the low-cost route. Writing and strategy edits use the full route.", models: ["project_interface_actions", "assistant.utility"], prompts: ["assistant.editSystem", "assistant.edit", "shared.operator"] },
    { id: "setup", label: "First-time setup", purpose: "Replies with setup guidance when the account has no working analysis connection.", models: ["assistant.setup"], prompts: ["assistant.setupSystem", "assistant.setup"] },
    { id: "agent", label: "Custom marketing task", purpose: "Sets how the standard Agent responds to a custom request. Requests for sector research or a full campaign use their dedicated workflows.", models: ["agent.run"], prompts: ["shared.operator", "agent.run", "agent.custom", "agent.deliveryConnected", "agent.deliveryUnavailable", "agent.careful", "agent.assertive", "agent.aggressive", "shared.context"], rules: ["agent.issueAudit"] },
    { id: "pulse", label: "Daily project pulse", purpose: "Sets the brief for the daily routine when a user enables it and leaves the default direction in place. Research and strategy use their corresponding model routes.", models: ["sector.search", "sector_expertise"], prompts: ["agent.dailyPulse"] },
  ] },
  { id: "brand-builder", label: "Brand Builder", tasks: [
    { id: "interview", label: "Interview questions", purpose: "Each question is shown directly to the creator. Their answers become the brief used by the Foundation step.", prompts: ["studio.question.project", "studio.question.audience", "studio.question.alternative", "studio.question.switch", "studio.question.origin", "studio.question.refusal", "studio.question.boundary", "studio.question.example", "studio.question.style", "studio.question.revision"] },
    { id: "foundation", label: "Foundation", purpose: "Builds the creator’s point of view, the creative direction, and the first semantic relationships from the interview and sources.", models: ["brand.foundation"], prompts: ["studio.composeFoundation", "studio.identityPrinciples", "studio.foundation", "studio.identity", "studio.retry"] },
    { id: "bible", label: "Brand Bible", purpose: "Writes the mission, manifesto, messaging, and 19 Brand chapters. The system prompt combines the Brand Builder principles, writing brief, and creative critique.", models: ["brand.bible"], prompts: ["studio.composeBible", "studio.identityPrinciples", "studio.bible", "studio.manifesto", "studio.critique", "studio.retry"], rules: ["manifesto.minWords", "manifesto.maxWords", "manifesto.oneParagraph", "manifesto.directVoice"] },
    { id: "chapters", label: "Chapter guidance", purpose: "Sets what each Brand Bible chapter must cover, with an example to follow and one to avoid.", prompts: [], view: "chapters" },
    { id: "guidelines", label: "Visual guidelines", purpose: "Writes the visual rules and briefs the application studies. Creative Assets controls how those briefs become images and SVG files.", models: ["brand.guidelines"], prompts: ["studio.composeGuidelines", "studio.guidelines", "studio.identityPrinciples", "studio.retry"], rules: ["brand.automaticArtwork"] },
    { id: "cube", label: "Semantic Cube", purpose: "Builds the six faces and links the words and signs to the brand’s central tension.", models: ["brand.cube"], prompts: ["studio.composeCube", "studio.expression", "studio.cube", "studio.identityPrinciples", "studio.retry"] },
    { id: "revision", label: "Revise a draft", purpose: "Applies the creator’s changes to the relevant section and keeps the rest of the draft consistent.", models: ["brand.revision"], prompts: ["studio.composeRevision", "studio.revision", "studio.bible", "studio.manifesto", "studio.expression", "studio.retry"] },
    { id: "sources", label: "Read source material", purpose: "Updates the saved Brand from supplied websites, decks, uploaded files and user corrections.", models: ["brain.build", "brain.refine"], prompts: ["brand.extractionSystem", "brand.extraction", "brand.correctionSystem", "brand.correction", "brand.websitePriority", "brand.deckPriority", "brand.evidencePriority"] },
    { id: "market", label: "Brand market research", purpose: "Adds independent category evidence when the Brand Builder needs it.", models: ["brand.research"], prompts: ["brand.research", "sector.searchSystem"], rules: ["brand.marketResearch"] },
  ] },
  { id: "research", label: "Research", tasks: [
    { id: "sector-discovery", label: "Find sector evidence", purpose: "Searches for independent buyer records, competitors and prices, dated triggers, and market data. Market research and audience runs bring their own brief to this search.", models: ["sector.search", "sector.searchFallback"], prompts: ["sector.searchSystem", "sector.search", "sector.buyerEvidence", "sector.alternatives", "sector.timingSignals", "sector.marketData", "sector.followUp", "agent.research", "agent.audience"] },
    { id: "sector-analysis", label: "Analyze sector evidence", purpose: "Reads and verifies the evidence before writing buyer, positioning, and outreach recommendations.", models: ["sector_expertise"], prompts: ["sector.analysisSystem", "sector.analysis"] },
    { id: "linkedin", label: "LinkedIn profiles", purpose: "Finds public profiles and verifies that each link matches the person and organization in the source record.", models: ["linkedin.search", "linkedin.extract"], prompts: ["linkedin.system", "linkedin.search", "linkedin.verifySystem", "linkedin.verify"] },
    { id: "opportunities", label: "Original opportunity planner", purpose: "This earlier planning route is currently unused. New research goes through Sector Expertise.", models: ["market_opportunity_plan"], prompts: ["sector.opportunitySystem", "sector.opportunity"], inactive: true },
  ] },
  { id: "strategy", label: "Strategy", tasks: [
    { id: "roles", label: "Expert review", purpose: "The researcher, creative strategist, and critic each receive their own brief, plus the campaign or social playbook for the request.", models: ["strategy.research", "strategy.creative", "strategy.critic"], prompts: ["strategy.research", "strategy.creative", "strategy.critic", "strategy.context", "agent.campaign", "agent.social", "agent.careful", "agent.assertive", "agent.aggressive", "strategy.positioning", "strategy.outboundContext", "shared.operator"] },
    { id: "territories", label: "Campaign territories", purpose: "Reconciles the reviews into distinct ideas and regenerates generic proposals when needed.", models: ["sector_campaign_territories", "regenerated_sector_campaign_territories"], prompts: ["strategy.reconciliationSystem", "strategy.reconciliation", "strategy.regenerationSystem", "strategy.regeneration"] },
    { id: "experiment", label: "Experiment plan", purpose: "Turns the selected territory into an experiment with a measurable outcome and clear stop and continue rules.", models: ["campaign_experiment"], prompts: ["strategy.experimentSystem", "strategy.experiment"] },
    { id: "panel", label: "Balanced review", purpose: "Runs independent reviews with the connected providers, then uses one separate route to reconcile them.", models: ["panel.review", "panel.synthesis"], prompts: ["panel.executionReviewer", "panel.marketReviewer", "panel.messageReviewer", "panel.review", "panel.synthesisSystem", "panel.synthesis"] },
  ] },
  { id: "campaigns", label: "Campaigns", tasks: [
    { id: "delivery", label: "Prepare the queue", purpose: "Converts approved work into channel-specific delivery items with the copy, assets, and dates the user will review.", models: ["approved_delivery_queue"], prompts: ["campaign.deliverySystem", "campaign.delivery"] },
    { id: "newsletter", label: "Newsletter", purpose: "Writes a newsletter using saved brand facts, direction, sender details, and relevant approved work.", models: ["newsletter_draft"], prompts: ["campaign.newsletterSystem", "campaign.newsletter"] },
    { id: "invitation", label: "Prospect invitation", purpose: "Writes or revises the invitation around the user’s goal, selected links, and preferred action order.", models: ["prospect_conversion_campaign", "prospect_invitation_revision"], prompts: ["campaign.invitationSystem", "campaign.invitation", "campaign.invitationEditSystem", "campaign.invitationEdit"] },
  ] },
  { id: "creative", label: "Creative Assets", tasks: [
    { id: "campaign-image", label: "Campaign image", purpose: "Creates an image for a campaign or adapts a selected library image.", models: ["media.image", "media.edit"], prompts: ["media.campaignArtwork", "shared.approvedBrand"], creative: {
      steps: ["Read the saved Brand and approved Brand Bible for voice, palette, typography and visual direction.", "Add recent campaign copy and the user’s creative brief to the image template.", "Send that text to the image model. For an edit, also send the selected image file."],
      samples: [{ id: "image", label: "New image" }, { id: "edit", label: "Image with a reference" }],
    } },
    { id: "studies", label: "Photography and studies", purpose: "Makes reference artwork for the Visual Guidelines when the project needs it.", models: ["media.image", "media.edit", "media.vector", "media.vectorAuthor"], prompts: ["studio.artwork", "studio.rasterDirection", "studio.vectorDirection", "media.svg"], rules: ["brand.automaticArtwork"], creative: {
      steps: ["Look for a suitable image or vector in the project’s existing assets.", "If one is needed, build the brief from the brand idea, palette, photography rules, composition and the specific study.", "Ask for a photo, illustration or editable vector based on the study’s format."],
      samples: [{ id: "photo", label: "Photograph" }, { id: "illustration", label: "Illustration" }, { id: "vector", label: "Vector study" }],
    } },
    { id: "logos", label: "Logo concepts", purpose: "Generates three editable SVG directions when the project has no saved brand mark.", models: ["media.vector", "media.vectorAuthor"], prompts: ["studio.logoConcept", "studio.logoDirection.wordmark", "studio.logoDirection.lettermark", "studio.logoDirection.symbol", "media.svg"], creative: {
      steps: ["Check Brand and the Content Library for an existing logo.", "Combine the exact brand name, idea, visual direction and palette with the wordmark, lettermark, or symbol brief.", "Request an editable SVG. If native SVG generation is unavailable, use the vector-authoring instructions."],
      samples: [{ id: "wordmark", label: "Wordmark" }, { id: "lettermark", label: "Lettermark" }, { id: "symbol", label: "Symbol" }],
    } },
    { id: "video", label: "Video", purpose: "Adds a timed motion brief to the campaign creative direction.", models: ["media.video"], prompts: ["media.video", "media.campaignArtwork", "shared.approvedBrand"], creative: {
      steps: ["Build the campaign artwork brief from the Brand, recent copy and user direction.", "Wrap that brief in the video instructions and supply the requested duration.", "Send the full brief with the aspect ratio and resolution to the video model."],
      samples: [{ id: "video", label: "Six-second clip" }],
    } },
    { id: "asset-review", label: "Review uploaded assets", purpose: "Classifies an existing asset, recommends reuse or changes, and flags material issues.", models: ["asset_decision", "project_issue_audit"], prompts: ["asset.analysisSystem", "asset.analysis", "asset.auditSystem", "asset.audit"], rules: ["agent.issueAudit"] },
    { id: "document", label: "PDF and deck content", purpose: "Writes the approved document’s content using the saved project and selected assets.", models: ["approved_project_document"], prompts: ["asset.documentSystem", "asset.document"] },
  ] },
];

export const creativeInputs: Record<string, string> = {
  kind: "Image or video", projectName: "Project name", approvedBrandInstructions: "Approved Brand Bible",
  clean: "Project description", clean5: "Audience", clean6: "Positioning", clean7: "Manifesto", clean8: "Voice",
  clean9: "Primary color", clean10: "Secondary color", clean11: "Accent color", clean12: "Light neutral", clean13: "Dark neutral",
  clean14: "Typography direction", Array: "Connected typefaces", Array16: "Typography by source", visualDirection: "Look and feel",
  clean18: "Photography rules", clean19: "Imagery rules", clean20: "Brand notes", latestContent: "Recent campaign content", direction: "User’s brief",
  mediaDirection: "Photo, illustration, or vector instructions", brandDetails: "Brand and study details", conceptDirection: "Selected logo brief",
  job: "Campaign artwork brief", job2: "Duration in seconds", job3: "Duration in seconds", format: "Photo or illustration", canon: "Approved brand data",
};

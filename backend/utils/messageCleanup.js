const Message = require('../models/Message');
const Chat = require('../models/Chat');
const { deleteFromCloudinary } = require('./cloudinaryUpload');

/**
 * Deletes a message's Cloudinary media (if any), removes the Message document
 * from MongoDB, and updates Chat.latestMessage if it pointed to this message.
 */
const deleteMessagePermanently = async (message) => {
  const publicIdOrUrl = message.mediaPublicId || message.mediaUrl;
  if (publicIdOrUrl) {
    await deleteFromCloudinary(publicIdOrUrl);
  }

  await Message.findByIdAndDelete(message._id);

  const chat = await Chat.findById(message.chat).select('latestMessage');
  if (chat && chat.latestMessage && chat.latestMessage.toString() === message._id.toString()) {
    const prevMsg = await Message.findOne({ chat: message.chat })
      .sort({ createdAt: -1 })
      .select('_id');
    await Chat.findByIdAndUpdate(message.chat, {
      latestMessage: prevMsg ? prevMsg._id : null,
    });
  }
};

module.exports = { deleteMessagePermanently };

